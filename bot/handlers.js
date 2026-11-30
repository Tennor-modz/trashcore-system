'use strict';
// ============================================================
//  Message + group middleware for every WhatsApp session.
//
//  Guard order on every incoming group message:
//    1. anti-sticker      2. anti-mention (status mention)
//    3. antilink          4. anti-bad-word     5. anti-tag
//  Each guard can delete, warn (3 warnings = kick) or kick.
// ============================================================

const NodeCache = require('node-cache');
const axios = require('axios');
const settings = require('./settings');
const wa = require('../lib/wa');
const activity = require('../database/activity');
const { getSetting } = require('../database');
const config = require('../config');

const groupCache = new NodeCache({ stdTTL: 120, checkperiod: 60 });
const lastNotice = new Map(); // `${chat}:${tag}` -> ts (notice throttling)

const normalizeNumber = settings.normalizeNumber;
const DEFAULT_TAG_LIMIT = 8;
const WARN_LIMIT = 3;

const GROUP_META_TIMEOUT_MS = 8000;
const groupMetaFailed = new Map(); // chat -> time of last failure (don't hammer WhatsApp)

// Never hangs: if WhatsApp doesn't answer in time we return {} so the command still runs.
async function getGroupMeta(sock, chatId) {
  const hit = groupCache.get(chatId);
  if (hit) return hit;
  const failedAt = groupMetaFailed.get(chatId);
  if (failedAt && Date.now() - failedAt < 15000) return {};
  try {
    const meta = await Promise.race([
      sock.groupMetadata(chatId),
      new Promise((_, rej) => setTimeout(() => rej(new Error('group metadata timed out')), GROUP_META_TIMEOUT_MS)),
    ]);
    if (meta) { groupCache.set(chatId, meta); groupMetaFailed.delete(chatId); }
    return meta || {};
  } catch (err) {
    groupMetaFailed.set(chatId, Date.now());
    console.warn(`[group-meta] ${chatId}: ${err?.message || err}`);
    return {};
  }
}

// Used by the socket so group sends reuse cached metadata instead of re-fetching it.
function getCachedGroupMeta(chatId) { return groupCache.get(chatId); }

function invalidateGroupCache(chatId) { groupCache.del(chatId); }

function formatUptime(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${d}d ${h}h ${m}m ${s % 60}s`;
}

// ── small helpers ────────────────────────────────────────────
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function isSudo(botNumber, number) {
  if (config.OWNER.includes(String(number))) return true;
  const raw = settings.get(botNumber, 'sudoUsers', []);
  const list = Array.isArray(raw) ? raw : [];
  const now = Date.now();
  return list.some((e) => String(e.number) === String(number) && (!e.expiresAt || e.expiresAt > now));
}

function noticeThrottled(chat, tag, ms = 12000) {
  const key = `${chat}:${tag}`;
  const now = Date.now();
  const prev = lastNotice.get(key) || 0;
  if (now - prev < ms) return true;
  lastNotice.set(key, now);
  if (lastNotice.size > 500) lastNotice.delete(lastNotice.keys().next().value);
  return false;
}

function mentionText(chat, botNumber, jid) {
  const tag = settings.memberTag(chat, botNumber);
  const base = `@${wa.bare(jid)}`;
  return tag ? `${base} ${tag}` : base;
}

// ── link / word detection ────────────────────────────────────
const GC_LINK = /(chat\.whatsapp\.com\/|chat\.whatsapp\.com\b)/i;
const LINK_PATTERNS = [
  /https?:\/\/\S+/i,
  /\bwww\.\S+/i,
  /\bwa\.me\/\S+/i,
  /\bchat\.whatsapp\.com\/\S+/i,
  /\bt\.me\/\S+/i,
  /\btelegram\.(me|dog)\/\S+/i,
  /\b[a-z0-9][a-z0-9-]{1,62}\.(com|net|org|io|me|ly|co|ke|app|xyz|link|site|online|store|tech|info|biz|tv|gg|ru|cn|in|uk|de|fr|es|it|nl|br|za|ng|gh|tz|ug|rw|et|pk|ae|sa|my|sg|ph|id|jp|kr|au|ca|us)(\/\S*)?\b/i,
];

function findLink(text) {
  const body = String(text || '');
  if (!body) return null;
  if (GC_LINK.test(body)) return 'gc';
  for (const re of LINK_PATTERNS) if (re.test(body)) return 'link';
  return null;
}

function mentionsIn(m) {
  const ctxs = [
    m.message?.extendedTextMessage?.contextInfo,
    m.message?.imageMessage?.contextInfo,
    m.message?.videoMessage?.contextInfo,
    wa.unwrap(m.message)?.extendedTextMessage?.contextInfo,
  ].filter(Boolean);
  const ids = new Set();
  for (const ctx of ctxs) for (const jid of ctx.mentionedJid || []) ids.add(jid);
  const text = wa.textOf(m.message);
  const atMentions = text.match(/@\d{6,}/g) || [];
  return { ids: [...ids], count: Math.max(ids.size, atMentions.length) };
}

// ── punishment engine ────────────────────────────────────────
async function deleteMessage(sock, chat, m) {
  try {
    await sock.sendMessage(chat, {
      delete: { remoteJid: chat, fromMe: false, id: m.key.id, participant: m.key.participant },
    });
    return true;
  } catch (err) {
    console.error('[guard] delete failed:', err.message);
    return false;
  }
}

async function warnMember(botNumber, chat, jid) {
  const key = `warn_${chat}_${jid}`;
  const current = Number(getSetting(key, 0) || 0) + 1;
  settings.set(botNumber, key, current); // group-scoped key stays global
  return current;
}

/**
 * Apply the configured action.
 * @returns {Promise<void>}
 */
async function punish(sock, m, botNumber, opts) {
  const { chat, senderJid, mode, reason, label } = opts;
  const senderNum = wa.bare(senderJid);
  const meta = await getGroupMeta(sock, chat);
  const status = await wa.botAdminStatus(sock, chat);
  // known=false: couldn't read the member list — try anyway rather than claim we're not admin
  const botIsAdmin = status.admin || !status.known;
  const targetP = wa.findParticipant(status.meta?.participants ? status.meta : meta, senderNum);

  let deleted = false;
  if (botIsAdmin) deleted = await deleteMessage(sock, chat, m);

  if (!botIsAdmin && !noticeThrottled(chat, 'need-admin')) {
    await sock.sendMessage(chat, {
      text: `⚠️ *${label}* is on, but I cannot delete messages.\nMake the bot a group admin with “Edit group settings”.`,
    }).catch(() => {});
    return;
  }

  if (mode === 'kick') {
    if (!targetP) return;
    if (wa.isAdminParticipant(targetP)) {
      if (!noticeThrottled(chat, `kick-admin:${senderNum}`)) {
        await sock.sendMessage(chat, {
          text: `🛡️ ${label}: ${mentionText(chat, botNumber, senderJid)} is an admin, so the kick was skipped.`,
          mentions: [senderJid],
        }).catch(() => {});
      }
      return;
    }
    const removeJid = targetP?.id || targetP?.jid || senderJid;
    try {
      await sock.groupParticipantsUpdate(chat, [removeJid], 'remove');
      await sock.sendMessage(chat, {
        text: `👢 *${label}* — ${mentionText(chat, botNumber, senderJid)} was removed from the group.`,
        mentions: [senderJid],
      }).catch(() => {});
    } catch (err) {
      console.error('[guard] kick failed:', err.message);
      await sock.sendMessage(chat, {
        text: `⚠️ ${label}: could not remove ${mentionText(chat, botNumber, senderJid)}. Check my admin rights.`,
        mentions: [senderJid],
      }).catch(() => {});
    }
    return;
  }

  if (mode === 'warn') {
    const count = await warnMember(botNumber, chat, senderJid);
    if (count >= WARN_LIMIT) {
      try {
        await sock.groupParticipantsUpdate(chat, [senderJid], 'remove');
        await sock.sendMessage(chat, {
          text: `🚫 ${mentionText(chat, botNumber, senderJid)} reached *${WARN_LIMIT}/${WARN_LIMIT}* warnings (${label}) and was removed.`,
          mentions: [senderJid],
        }).catch(() => {});
      } catch { /* ignore */ }
      return;
    }
    if (!noticeThrottled(chat, `warn:${senderNum}:${label}`)) {
      await sock.sendMessage(chat, {
        text: `⚠️ *${label}*\n${mentionText(chat, botNumber, senderJid)} — warning ${count}/${WARN_LIMIT}.${deleted ? ' Message deleted.' : ''}`,
        mentions: [senderJid],
      }).catch(() => {});
    }
    return;
  }

  // mode === 'delete'
  if (!noticeThrottled(chat, `del:${senderNum}:${label}`)) {
    await sock.sendMessage(chat, {
      text: `🗑️ *${label}* — message from ${mentionText(chat, botNumber, senderJid)} deleted.`,
      mentions: [senderJid],
    }).catch(() => {});
  }
}

// ── status mentions (anti-mention) ───────────────────────────
function statusMentionOf(m) {
  const msg = wa.unwrap(m.message);
  const isStatusPayload = !!(m.message?.groupStatusMessage || m.message?.groupStatusMessageV2
    || msg.groupStatusMessage || msg.groupStatusMessageV2);
  const ctx = m.message?.extendedTextMessage?.contextInfo || msg.extendedTextMessage?.contextInfo
    || m.message?.imageMessage?.contextInfo || msg.imageMessage?.contextInfo
    || m.message?.videoMessage?.contextInfo || msg.videoMessage?.contextInfo;
  const groups = ctx?.groupMentions?.map((g) => g.groupJid) || [];
  const contextGroups = m.message?.messageContextInfo?.groupMentions?.map((g) => g.groupJid) || [];
  return { isStatusPayload, groups: [...new Set([...groups, ...contextGroups].filter(Boolean))] };
}

async function handleStatusMention(sock, m, botNumber, chat) {
  const info = statusMentionOf(m);
  if (!info.isStatusPayload && !info.groups.length) return false;

  const senderJid = m.key.participant || m.key.remoteJid;
  const senderNum = wa.bare(senderJid);
  if (wa.isSelf(sock, senderNum) || m.key.fromMe) return false;
  if (isSudo(botNumber, senderNum)) return false;

  // A status mention delivered inside a group: the notification itself can be deleted.
  if (chat.endsWith('@g.us')) {
    const feature = settings.groupFeature(chat, 'antimention', false);
    if (!feature.enabled) return false;

    const meta = await getGroupMeta(sock, chat);
    const member = wa.findParticipant(meta, senderNum);
    if (member && wa.isAdminParticipant(member)) return false;

    await punish(sock, m, botNumber, {
      chat, senderJid, mode: feature.mode, label: 'Anti mention',
      reason: 'status mention',
    });
    return true;
  }
  return false;
}

/** Status broadcast that mentions one or more groups → kick mode acts there. */
async function runStatusMentions(sock, m, botNumber) {
  try {
    const info = statusMentionOf(m);
    if (!info.groups.length) return;
    const senderJid = m.key.participant || m.key.remoteJid;
    const senderNum = wa.bare(senderJid);
    if (wa.isSelf(sock, senderNum)) return;
    if (isSudo(botNumber, senderNum)) return;

    for (const groupJid of info.groups) {
      if (!groupJid.endsWith('@g.us')) continue;
      const feature = settings.groupFeature(groupJid, 'antimention', false);
      if (!feature.enabled) continue;

      const meta = await getGroupMeta(sock, groupJid);
      const member = wa.findParticipant(meta, senderNum);
      if (!member || wa.isAdminParticipant(member)) continue;

      if (feature.mode !== 'kick') {
        const dm = wa.dmJid(sock);
        if (dm && !noticeThrottled(groupJid, `statusdel:${senderNum}`, 60000)) {
          await sock.sendMessage(dm, {
            text:
              `⚠️ *Anti mention* (${feature.mode})\n\n` +
              `@${senderNum} mentioned ${meta.subject || groupJid} in a status.\n` +
              `WhatsApp does not let a bot delete someone else's status — ` +
              `switch the mode to *kick* if the member should be removed.`,
            mentions: [senderJid],
          }).catch(() => {});
        }
        continue;
      }

      try {
        await sock.groupParticipantsUpdate(groupJid, [senderJid], 'remove');
        await sock.sendMessage(groupJid, {
          text: `👢 *Anti mention* — ${mentionText(groupJid, botNumber, senderJid)} mentioned this group in a status and was removed.`,
          mentions: [senderJid],
        }).catch(() => {});
      } catch (err) {
        console.error('[antimention] kick failed:', err.message);
      }
    }
  } catch (err) {
    console.error('[antimention]', err.message);
  }
}

// ── the guard chain ──────────────────────────────────────────
// A command must never be eaten by a guard: moderating `!menu` makes the
// bot look dead in groups.
function isCommandTrigger(sock, m, botNumber) {
  try {
    const prefix = String(settings.get(botNumber, 'prefix', '.') || '').trim();
    if (!prefix) return false;
    const body = (wa.textOf(m.message) || '').trimStart();
    return body.startsWith(prefix) && body.length > prefix.length;
  } catch { return false; }
}

const GUARD_DEBUG = /^(1|true|on)$/i.test(process.env.GUARD_DEBUG || '');
const gdbg = (...a) => { if (GUARD_DEBUG) console.log('[guard]', ...a); };

async function runGuards(sock, m, botNumber) {
  try {
    const chat = m.key.remoteJid;
    if (!chat?.endsWith('@g.us')) return false;
    if (isCommandTrigger(sock, m, botNumber)) return false;
    if (m.key.fromMe) { gdbg('skip: sent from the bot account itself'); return false; }

    const senderJid = m.key.participant || chat;
    const senderNum = wa.bare(senderJid);
    if (wa.isSelf(sock, senderNum)) { gdbg('skip: sender is the bot'); return false; }
    if (isSudo(botNumber, senderNum)) { gdbg(`skip: ${senderNum} is owner/sudo`); return false; }

    const meta = await getGroupMeta(sock, chat);
    const member = wa.findParticipant(meta, senderNum);
    if (member && wa.isAdminParticipant(member)) { gdbg(`skip: ${senderNum} is a group admin`); return false; }
    if (!member) gdbg(`note: ${senderNum} not found in member list (${(meta.participants || []).length} members loaded)`);

    const msg = wa.unwrap(m.message);

    // 1. anti-sticker
    if (msg.stickerMessage) {
      const f = settings.groupFeature(chat, 'antisticker', false);
      if (f.enabled) {
        await punish(sock, m, botNumber, { chat, senderJid, mode: f.mode, label: 'Anti sticker' });
        return true;
      }
    }

    const body = wa.textOf(m.message);

    // 3. antilink
    if (body) {
      const link = findLink(body);
      if (link) {
        const gc = settings.groupFeature(chat, 'antilinkgc', false);
        const any = settings.groupFeature(chat, 'antilink', false);
        const active = (link === 'gc' && gc.enabled) ? gc : (any.enabled ? any : null);
        if (active) {
          await punish(sock, m, botNumber, {
            chat, senderJid, mode: active.mode,
            label: link === 'gc' ? 'Antilink GC' : 'Antilink',
          });
          return true;
        }
      }
    }

    // 4. anti-bad-word
    if (body) {
      const f = settings.groupFeature(chat, 'antibadword', false);
      if (f.enabled) {
        const raw = getSetting(`antibadword_${chat}`, { enabled: false, words: [] });
        const words = (Array.isArray(raw?.words) ? raw.words : []).filter(Boolean);
        if (words.length) {
          const hit = words.find((w) => new RegExp(`(^|[^a-z0-9])${escapeRegex(w)}([^a-z0-9]|$)`, 'i').test(body));
          if (hit) {
            await punish(sock, m, botNumber, { chat, senderJid, mode: f.mode, label: 'Anti bad word' });
            return true;
          }
        }
      }
    }

    // 5. anti-tag (mass mentions)
    const { count } = mentionsIn(m);
    if (count > 0) {
      const raw = getSetting(`antitag_${chat}`, { enabled: false, mode: 'delete' });
      const f = settings.groupFeature(chat, 'antitag', false);
      const limit = Number(raw?.limit) > 0 ? Number(raw.limit) : DEFAULT_TAG_LIMIT;
      if (f.enabled && count >= limit) {
        await punish(sock, m, botNumber, {
          chat, senderJid, mode: f.mode,
          label: `Anti tag (${count} mentions)`,
        });
        return true;
      }
    }

    return false;
  } catch (err) {
    console.error('[guards]', err?.message || err);
    return false;
  }
}

// Backwards compatible name used by older code paths.
const runAntilink = runGuards;

// ── activity tracking ────────────────────────────────────────
function trackActivity(sock, m) {
  try {
    const chat = m?.key?.remoteJid;
    if (!chat?.endsWith('@g.us')) return;
    if (m.key.remoteJid === 'status@broadcast') return;
    const jid = m.key.participant || chat;
    if (wa.isSelf(sock, jid)) return;
    if (!wa.textOf(m.message) && !wa.mediaOf(m.message)) return;
    activity.record(chat, jid, m.pushName || '');
  } catch { /* never break a message */ }
}

// ── presence + bio ───────────────────────────────────────────
const presenceState = new Map();
function runAutoPresence(sock, m, botNumber) {
  try {
    const chatId = m.key.remoteJid;
    if (settings.get(botNumber, 'autoTyping', false)) sock.sendPresenceUpdate('composing', chatId).catch(() => {});
    if (settings.get(botNumber, 'autoRecord', false)) sock.sendPresenceUpdate('recording', chatId).catch(() => {});
    const key = `${botNumber}:${chatId}`;
    const now = Date.now();
    if ((presenceState.get(key) || 0) + 30_000 > now) return;
    presenceState.set(key, now);
    if (presenceState.size > 400) presenceState.delete(presenceState.keys().next().value);
    sock.sendPresenceUpdate('available', chatId).catch(() => {});
  } catch { /* ignore */ }
}

const lastBio = new Map();
function runAutoBio(sock, botNumber) {
  try {
    if (!settings.get(botNumber, 'autoBio', false)) return;
    const now = Date.now();
    if ((lastBio.get(botNumber) || 0) + 60_000 > now) return;
    lastBio.set(botNumber, now);
    sock.updateProfileStatus(`APEX MD || Runtime: ${formatUptime(now - (global.botStartTime || now))}`).catch(() => {});
  } catch { /* ignore */ }
}

// ── group join / leave / promote / demote ────────────────────
async function handleGroupParticipants(sock, update, botNumber) {
  try {
    const { id, participants, action } = update;
    invalidateGroupCache(id);

    const actor = wa.bare(update.author || '');
    const selfNumber = botNumber || settings.botNumberOf(sock, '');

    if ((action === 'promote' || action === 'demote') && actor && actor !== selfNumber) {
      const featName = action === 'promote' ? 'antipromote' : 'antidemote';
      const f = settings.groupFeature(id, featName, false);
      if (f.enabled) {
        // fresh lookup: the member list just changed, and the bot may be known by LID
        const status = await wa.botAdminStatus(sock, id, { fresh: true });
        if (status.known && !status.admin) {
          if (!noticeThrottled(id, 'guard-admin')) {
            await sock.sendMessage(id, {
              text: `⚠️ *${featName}* is on, but I am not a group admin so nothing was reverted.`,
            }).catch(() => {});
          }
          return;
        }
        // (if we couldn't tell, we just try — a real failure is reported below)

        for (const jid of participants) {
          try {
            if (action === 'promote') await sock.groupParticipantsUpdate(id, [jid], 'demote');
            else await sock.groupParticipantsUpdate(id, [jid], 'promote');

            if (f.mode === 'kick') {
              await sock.groupParticipantsUpdate(id, [jid], 'remove');
              await sock.sendMessage(id, {
                text: `👢 *${featName}* — ${mentionText(id, botNumber, jid)} was removed for an unauthorized ${action}.`,
                mentions: [jid],
              }).catch(() => {});
            } else {
              await sock.sendMessage(id, {
                text: `🛡️ *${featName}* — the unauthorized ${action} of ${mentionText(id, botNumber, jid)} was reverted.`,
                mentions: [jid],
              }).catch(() => {});
            }
          } catch (err) {
            console.error(`[${featName}]`, err.message);
            if (!noticeThrottled(id, `fail:${featName}`)) {
              await sock.sendMessage(id, {
                text: `⚠️ *${featName}* could not undo that ${action}. Check my admin rights.`,
              }).catch(() => {});
            }
          }
        }
        return;
      }
    }

    const welcomeValue = settings.get(botNumber, `welcome_${id}`, false);
    const goodbyeValue = settings.get(botNumber, `goodbye_${id}`, false);
    const welcomeOn = typeof welcomeValue === 'object' ? !!welcomeValue.enabled : !!welcomeValue;
    const goodbyeOn = typeof goodbyeValue === 'object' ? !!goodbyeValue.enabled : !!goodbyeValue;
    if (action === 'add' && !welcomeOn) return;
    if (action === 'remove' && !goodbyeOn) return;

    const meta = await getGroupMeta(sock, id);
    const groupName = meta.subject || 'this group';
    const memberCount = meta.participants?.length || 0;

    for (const jid of participants) {
      let pp = null;
      let ppUrl = '';
      try {
        ppUrl = await sock.profilePictureUrl(jid, 'image');
        const res = await axios.get(ppUrl, { responseType: 'arraybuffer', timeout: 8000 });
        pp = Buffer.from(res.data);
      } catch {
        try {
          const res = await axios.get('https://i.ibb.co/Kj7J3Rg/default-avatar.jpg', { responseType: 'arraybuffer', timeout: 8000 });
          pp = Buffer.from(res.data);
        } catch { /* ignore */ }
      }

      const tag = mentionText(id, botNumber, jid);
      if (action === 'add' && welcomeOn) {
        await sock.sendMessage(id, {
          image: pp || { url: 'https://i.ibb.co/Kj7J3Rg/default-avatar.jpg' },
          caption:
            `╭───────────────────╮\n` +
            `   ✨ *WELCOME* ✨\n` +
            `╰───────────────────╯\n\n` +
            `${welcomeValue?.message || `${tag} just joined.`}\n\n` +
            `• Group   : ${groupName}\n` +
            `• Members : ${memberCount}\n\n` +
            `_Say hello and make them feel at home._`,
          mentions: [jid],
        }).catch(() => {});
      }

      if (action === 'remove' && goodbyeOn) {
        await sock.sendMessage(id, {
          image: pp || { url: 'https://i.ibb.co/Kj7J3Rg/default-avatar.jpg' },
          caption:
            `╭───────────────────╮\n` +
            `   👋 *GOODBYE* 👋\n` +
            `╰───────────────────╯\n\n` +
            `${goodbyeValue?.message || `${tag} left the group.`}\n\n` +
            `• Group   : ${groupName}\n` +
            `• Members : ${memberCount}\n\n` +
            `_We will miss you._`,
          mentions: [jid],
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.error('[welcome/goodbye]', err?.message || err);
  }
}

module.exports = {
  isCommandTrigger,
  getGroupMeta, getCachedGroupMeta, invalidateGroupCache, runGuards, runAntilink,
  trackActivity, runAutoPresence, runAutoBio, handleGroupParticipants,
  formatUptime, mentionText, isSudo,
};
