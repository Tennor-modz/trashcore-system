// ============================================================
//  APEX MD WHATSAPP BOT
//  index.js — socket connection, session, and message events
//
//  Session compatibility patch
//    • accepts apexmd~ / apex-md~ / APEX MD~ / trashcore~ prefixes
//    • accepts a short ID (APEX-MD-7K4Q2) and claims it once from
//      the pairing site, so SESSION_ID can stay short
//    • validates the blob before writing creds.json
//    • pairing code no longer passes a custom string (this baileys
//      fork echoes it back instead of generating a real code)
//
//  Web dashboard
//    • Express status page on WEB_PORT (default 3000)
//    • live bot uptime, VPS stats, deployment date, creator
// ============================================================

const fs        = require('fs');
const path      = require('path');
const pino      = require('pino');
const chalk     = require('chalk');
const readline  = require('readline');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  DisconnectReason
} = require('@mdsockets/baileys');

const { loadPlugins, watchPlugins, plugins } = require('./pluginStore');
const { initDatabase }                        = require('./database');
const { logMessage }                           = require('./database/logger');
const { installSessionGuard }                  = require('./session-guard');
const { startWebServer }                       = require('./web/server');
const config                                   = require('./config');
const settings                                 = require('./bot/settings');
const handlers                                 = require('./bot/handlers');

global.botStartTime = Date.now();
global.botNumber    = null;
global.pluginCount  = 0;

let dbReady        = false;
let pluginsWatching = false;

// ─── console logger ──────────────────────────────────────────

const C = {
  arrow:     chalk.hex('#ff6ac1').bold,
  dmBar:     chalk.hex('#00ffe0'),
  dmHeader:  chalk.hex('#00ffe0').bold,
  dmLabel:   chalk.hex('#a0a8c8'),
  dmValue:   chalk.hex('#ffffff'),
  dmName:    chalk.hex('#ffdd57').bold,
  dmMsg:     chalk.hex('#ff9f43'),
  gcBar:     chalk.hex('#bd93f9'),
  gcHeader:  chalk.hex('#bd93f9').bold,
  gcLabel:   chalk.hex('#a0a8c8'),
  gcValue:   chalk.hex('#ffffff'),
  gcName:    chalk.hex('#50fa7b').bold,
  gcGroup:   chalk.hex('#ff79c6'),
  gcMsg:     chalk.hex('#8be9fd'),
  sysBar:    chalk.hex('#ffb86c'),
  sysHeader: chalk.hex('#ffb86c').bold,
  sysValue:  chalk.hex('#f1fa8c'),
  errBar:    chalk.hex('#ff5555'),
  errHeader: chalk.hex('#ff5555').bold,
  errValue:  chalk.hex('#ff5555'),
  okHeader:  chalk.hex('#50fa7b').bold,
  okValue:   chalk.hex('#50fa7b'),
  time:      chalk.hex('#6272a4'),
  dim:       chalk.hex('#44475a'),
  bold:      chalk.hex('#f8f8f2').bold,
};

function hbar(colorFn, char = '─', len = 48) {
  return colorFn(char.repeat(len));
}

function logOk(msg)   { console.log(`${C.arrow('»')}  ${C.okHeader('[OK]')}   ${C.okValue(msg)}`); }
function logSys(msg)  { console.log(`${C.arrow('»')}  ${C.sysHeader('[SYS]')}  ${C.sysValue(msg)}`); }
function logWarn(msg) { console.log(`${C.arrow('»')}  ${C.sysHeader('[WARN]')} ${C.sysValue(msg)}`); }
function logErr(msg)  { console.log(`${C.arrow('»')}  ${C.errHeader('[ERR]')}  ${C.errValue(msg)}`); }

function logReconnect() {
  console.log('');
  console.log(hbar(C.sysBar, '─', 56));
  console.log(`${C.arrow('»')}  ${C.sysHeader('Connection closed — reconnecting in 3s...')}`);
  console.log(hbar(C.sysBar, '─', 56));
  console.log('');
}

function logLoggedOut() {
  console.log('');
  console.log(hbar(C.errBar, '─', 56));
  logErr('Logged out. Delete session folder and restart.');
  console.log(hbar(C.errBar, '─', 56));
  console.log('');
}

function printBanner() {
  console.log('');
  console.log(C.gcBar('  ╔' + '═'.repeat(52) + '╗'));
  console.log(C.gcBar('  ║') + C.bold('                ⚡ APEX MD ⚡                ') + C.gcBar('║'));
  console.log(C.gcBar('  ╚' + '═'.repeat(52) + '╝'));
  console.log('');
}

function printConnected(botNumber, pluginCount, prefix) {
  const uptime = formatUptime(Date.now() - global.botStartTime);
  const A = C.arrow('»');
  console.log('');
  console.log(hbar(C.dmBar, '═', 56));
  console.log(`${A}  ${C.dmHeader('STATUS')}        ${chalk.hex('#50fa7b').bold('ONLINE ●')}`);
  console.log(`${A}  ${C.dmLabel('Number:')}      ${chalk.hex('#ffdd57').bold('+' + botNumber)}`);
  console.log(`${A}  ${C.dmLabel('Plugins:')}     ${chalk.hex('#50fa7b').bold(String(pluginCount))}`);
  console.log(`${A}  ${C.dmLabel('Prefix:')}      ${chalk.hex('#ffb86c').bold(prefix)}`);
  console.log(`${A}  ${C.dmLabel('Uptime:')}      ${C.time(uptime)}`);
  console.log(hbar(C.dmBar, '═', 56));
  console.log('');
}

// ─── caches ──────────────────────────────────────────────────

global.getGroupMeta = handlers.getGroupMeta;
global.invalidateGroupCache = handlers.invalidateGroupCache;

// ─── message queue ───────────────────────────────────────────

const QUEUE_CONCURRENCY = 5;
let   activeWorkers     = 0;
const messageQueue      = [];

function enqueueMessage(handler) {
  messageQueue.push(handler);
  drainQueue();
}

function drainQueue() {
  while (activeWorkers < QUEUE_CONCURRENCY && messageQueue.length > 0) {
    const handler = messageQueue.shift();
    activeWorkers++;
    handler().finally(() => {
      activeWorkers--;
      drainQueue();
    });
  }
}

// ─── helpers ─────────────────────────────────────────────────

function formatUptime(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${d}d ${h}h ${m}m ${s % 60}s`;
}

function normalizeNumber(jid) {
  return jid ? jid.split('@')[0].split(':')[0] : '';
}

function cleanOldCache() {
  const cacheFolder = path.join(__dirname, 'cache');
  if (!fs.existsSync(cacheFolder)) return;
  for (const file of fs.readdirSync(cacheFolder)) {
    try { fs.unlinkSync(path.join(cacheFolder, file)); } catch {}
  }
}

function question(query) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(query, ans => { rl.close(); resolve(ans.trim()); }));
}

function getHandleMessage() {
  delete require.cache[require.resolve('./command')];
  return require('./command');
}

// ─── session helpers ─────────────────────────────────────────

const sessionDir = path.join(__dirname, 'session');
const credsPath  = path.join(sessionDir, 'creds.json');

// Accepts: apexmd~  APEX MD~  apex-md~  trashcore~
const PREFIX_RE = /^(?:apexmd|apex[\s_-]?md|trashcore)~(.+)$/i;

// Accepts: APEX-MD-7K4Q2
const SHORT_ID_RE = /^apex[\s_-]?md-([A-Z0-9]{4,8})$/i;

const SESSION_API = (config.SESSION_API || 'https://pairing.drexapp.space').replace(/\/+$/, '');

/**
 * Turn whatever is in SESSION_ID into raw base64.
 * A short ID is claimed once from the pairing site; a prefixed
 * string has the prefix stripped; a bare string passes through.
 */
async function resolveSessionValue(rawValue) {
  const value = String(rawValue || '').trim();
  if (!value) return null;

  if (SHORT_ID_RE.test(value)) {
    const res = await fetch(`${SESSION_API}/session/${value.toUpperCase()}`);
    if (!res.ok) {
      throw new Error(
        res.status === 404
          ? 'ID is not claimable — already used, expired (60 min), or never completed'
          : `claim failed with HTTP ${res.status}`
      );
    }
    const text = (await res.text()).trim();
    return text.replace(PREFIX_RE, '$1');
  }

  const m = value.match(PREFIX_RE);
  return m ? m[1] : value;          // strip prefix, or use as-is
}

async function saveSessionFromConfig() {
  try {
    const base64Data = await resolveSessionValue(config.SESSION_ID);
    if (!base64Data) return false;

    // validate before writing — a truncated or foreign string would
    // otherwise fail much later with an unrelated error
    const decoded = Buffer.from(base64Data, 'base64').toString('utf8');
    const creds = JSON.parse(decoded);
    if (!creds?.me?.id || !creds?.noiseKey?.private) {
      logErr('Session string is missing account keys');
      return false;
    }

    await fs.promises.mkdir(sessionDir, { recursive: true });
    await fs.promises.writeFile(credsPath, Buffer.from(base64Data, 'base64'));
    logOk('Session saved from SESSION_ID');
    return true;
  } catch (err) {
    logErr(`Failed to save session: ${err.message}`);
    return false;
  }
}

// ─── main bot ────────────────────────────────────────────────

async function starttrashcore() {
  loadPlugins();
  if (!pluginsWatching) {
    watchPlugins();
    pluginsWatching = true;
  }
  logOk(`Loaded ${plugins.size} plugins`);
  global.pluginCount = plugins.size;

  const { state, saveCreds } = await useMultiFileAuthState('./session');
  const { version }          = await fetchLatestBaileysVersion();

  const trashcore = makeWASocket({
    version,
    keepAliveIntervalMs: 30000,
    printQRInTerminal:   false,
    logger: pino({ level: 'silent' }),
    auth: {
      creds: state.creds,
      keys:  makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' }))
    },
    browser:             ['Ubuntu', 'Chrome', '120.0.0.0'],
    syncFullHistory:     false,
    markOnlineOnConnect: false
  });

  // Repair libsignal "No sessions" errors on send — fresh pairs
  // often hit this because the recipient device list isn't synced
  // yet. Must run before any sendMessage call below.
  installSessionGuard(trashcore, { log: logWarn });

  trashcore.ev.on('creds.update', saveCreds);

  // Pairing
  if (!state.creds.registered && (!config.SESSION_ID || config.SESSION_ID === '')) {
    try {
      const phoneNumber = await question(C.sysValue('[ = ] Enter your WhatsApp number (with country code):\n'));
      const cleanNumber = phoneNumber.replace(/[^0-9]/g, '');
      console.clear();
      printBanner();
      // no custom code: this fork echoes any string you pass, so the
      // user would be shown a literal instead of a working code
      const pairCode = await trashcore.requestPairingCode(cleanNumber);
      console.log('');
      console.log(`${C.arrow('»')}  ${C.bold('Pairing Code:')}  ${chalk.hex('#ffdd57').bold(pairCode)}`);
      console.log(`${C.arrow('»')}  ${C.time('Approve on your phone...')}`);
      console.log('');
    } catch (err) {
      logErr(`Pairing failed: ${err.message}`);
    }
  }

  // ─── connection.update ───────────────────────────────────
  trashcore.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
    if (connection === 'close') {
      const reason = lastDisconnect?.error?.output?.statusCode;
      if (reason !== DisconnectReason.loggedOut) {
        logReconnect();
        setTimeout(() => starttrashcore(), 3000);
      } else {
        logLoggedOut();
      }
    }

    if (connection === 'open') {
      const botNumber = normalizeNumber(trashcore.user.id);
      global.botNumber = botNumber;

      if (!dbReady) {
        await initDatabase();
        dbReady = true;
      }
      cleanOldCache();

      const prefix = settings.get(botNumber, 'prefix', config.PREFIX);

      printConnected(botNumber, plugins.size, prefix);

      trashcore.sendMessage(`${botNumber}@s.whatsapp.net`, {
        text:
          `💠 *APEX MD ACTIVATED!*\n\n` +
          `> ❐ Prefix  : ${prefix}\n` +
          `> ❐ Plugins : ${plugins.size}\n` +
          `> ❐ Number  : wa.me/${botNumber}\n` +
          `✓ Uptime: _${formatUptime(Date.now() - global.botStartTime)}_`
      }).catch(() => {});

      // AntiDelete
      const initAntiDelete = require('./database/antiDelete');
      initAntiDelete(trashcore, {
        botNumber: `${botNumber}@s.whatsapp.net`,
        dbPath:    './database/antidelete.json',
        enabled:   true
      });
      logOk('AntiDelete active');
    }
  });

  // ─── messages.upsert ─────────────────────────────────────
  trashcore.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify' || !dbReady) return;

    for (const m of messages) {
      if (!m?.message) continue;

      enqueueMessage(async () => {
        try {
          // Status view
          if (m.key.remoteJid === 'status@broadcast') {
            const enabled = settings.get(normalizeNumber(trashcore.user.id), 'statusView', true);
            if (enabled) trashcore.readMessages([m.key]).catch(() => {});
            return;
          }

          // Unwrap ephemeral
          if (m.message?.ephemeralMessage) m.message = m.message.ephemeralMessage.message;

          const botNumber = normalizeNumber(trashcore.user?.id);
          handlers.trackActivity(trashcore, m);
          handlers.runAutoPresence(trashcore, m, botNumber);
          handlers.runAutoBio(trashcore, botNumber);
          if (await handlers.runGuards(trashcore, m, botNumber)) return;

          // Log + dispatch
          await logMessage(m, trashcore);
          await getHandleMessage()(trashcore, m);

        } catch (err) {
          logErr(`[messages.upsert] ${err.message}`);
        }
      });
    }
  });

  trashcore.ev.on('group-participants.update', (update) => {
    handlers.handleGroupParticipants(
      trashcore,
      update,
      normalizeNumber(trashcore.user?.id),
    ).catch((err) => logErr(`[group participants] ${err.message}`));
  });
}

// ─── entry point ─────────────────────────────────────────────

async function sessionID() {
  printBanner();
  try {
    await fs.promises.mkdir(sessionDir, { recursive: true });

    if (fs.existsSync(credsPath)) {
      logOk('Existing session found. Starting...');
      await starttrashcore();
      return;
    }

    // any non-empty SESSION_ID is attempted — prefixed string or short ID
    if (config.SESSION_ID && config.SESSION_ID.trim()) {
      const ok = await saveSessionFromConfig();
      if (ok) {
        logOk('SESSION_ID loaded. Starting...');
        await starttrashcore();
        return;
      }
      logWarn('SESSION_ID failed. Falling back to pairing...');
    }

    logWarn('No session found. Starting pairing flow...');
    await starttrashcore();
  } catch (error) {
    logErr(`Startup error: ${error.message}`);
  }
}

// ─── boot ────────────────────────────────────────────────────
// Start the status page immediately — independent of WhatsApp state
startWebServer(config.WEB_PORT || 3000);
sessionID();
