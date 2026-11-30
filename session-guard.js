// ============================================================
//  session-guard.js — survive libsignal "No sessions"
//
//  Drop this into the bot and call it once, right after
//  makeWASocket():
//
//    const { installSessionGuard } = require('./session-guard')
//    const trashcore = makeWASocket({ ... })
//    installSessionGuard(trashcore)
//
//  Why it is needed: libsignal throws
//    SessionError: No sessions
//  from session_cipher.js when it has no session record for the
//  recipient. On a freshly paired device the recipient device list
//  is sometimes not yet known, so the first send after connecting
//  fails. Forcing a bundle fetch and retrying resolves it without
//  killing the process.
// ============================================================

function isNoSessions(err) {
  const msg = String(err?.message || err || '')
  return /no sessions/i.test(msg) || /SessionError/i.test(msg)
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function refreshSessions(sock, jid) {
  const jids = Array.isArray(jid) ? jid : [jid]

  // force a fresh prekey bundle fetch for the target
  if (typeof sock.assertSessions === 'function') {
    try {
      await sock.assertSessions(jids, true)
      return
    } catch (e) {
      // fall through to the query path below
    }
  }

  // older shapes: ask WhatsApp for the device list directly
  try {
    await sock.query({
      tag: 'iq',
      attrs: { to: '@s.whatsapp.net', type: 'get', xmlns: 'encrypt' },
      content: [
        {
          tag: 'key',
          attrs: {},
          content: jids.map((j) => ({ tag: 'user', attrs: { jid: j } })),
        },
      ],
    })
  } catch (e) {
    /* best effort */
  }
}

/**
 * Wrap sendMessage / relayMessage so a missing Signal session is
 * repaired and retried once instead of taking the process down.
 */
function installSessionGuard(sock, options = {}) {
  if (!sock || sock.__sessionGuard) return sock

  const log = options.log || ((...a) => console.error('[guard]', ...a))
  const retries = options.retries ?? 1

  sock.__sessionGuard = true

  for (const method of ['sendMessage', 'relayMessage']) {
    const original = sock[method]
    if (typeof original !== 'function') continue

    sock[method] = async function guarded(...args) {
      const [jid] = args
      let lastErr

      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          return await original.apply(sock, args)
        } catch (err) {
          lastErr = err
          if (!isNoSessions(err)) throw err

          log(`no signal session for ${jid} — refreshing (attempt ${attempt + 1})`)
          await refreshSessions(sock, jid)
          await wait(750)
        }
      }

      log(`still failing for ${jid}, giving up`)
      throw lastErr
    }
  }

  return sock
}

module.exports = { installSessionGuard, isNoSessions }