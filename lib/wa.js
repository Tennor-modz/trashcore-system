'use strict';
// ============================================================
//  lib/wa.js  —  small WhatsApp helpers shared by the bot
//  Everything here is cheap and never throws upwards.
// ============================================================

const { downloadContentFromMessage, jidNormalizedUser } = require('@mdsockets/baileys');

const bare = (jid) => String(jid || '').split('@')[0].split(':')[0];
const isGroupJid = (jid) => String(jid || '').endsWith('@g.us');

/** The bot's own phone-number JID (never a LID). */
function selfJid(sock) {
  const candidates = [
    sock?.user?.id,
    sock?.sessionPhone ? `${sock.sessionPhone}@s.whatsapp.net` : null,
    sock?.user?.phoneNumber,
  ].filter(Boolean);

  for (const raw of candidates) {
    const s = String(raw);
    if (s.includes('@lid')) continue;
    const num = bare(s);
    if (num) return `${num}@s.whatsapp.net`;
  }
  return null;
}

/** Where auto-forwards (anti-delete / anti view-once / .vv) are delivered. */
function dmJid(sock) {
  return selfJid(sock) || (sock?.sessionPhone ? `${sock.sessionPhone}@s.whatsapp.net` : null);
}

/** Deep unwrap of the wrappers WhatsApp likes to stack. */
function unwrap(message) {
  let m = message;
  for (let i = 0; i < 12 && m; i++) {
    let next = null;
    if (m.ephemeralMessage?.message) next = m.ephemeralMessage.message;
    else if (m.viewOnceMessage?.message) next = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) next = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension?.message) next = m.viewOnceMessageV2Extension.message;
    else if (m.documentWithCaptionMessage?.message) next = m.documentWithCaptionMessage.message;
    else if (m.editedMessage?.message) next = m.editedMessage.message;
    else if (m.groupStatusMessageV2?.message) next = m.groupStatusMessageV2.message;
    else if (m.groupStatusMessage?.message) next = m.groupStatusMessage.message;
    if (!next) break;
    m = next;
  }
  return m || {};
}

/** All the text forms of a message (body, captions, button replies). */
function textOf(message) {
  const msg = unwrap(message);
  if (!msg) return '';
  return (
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    msg.documentMessage?.caption ||
    msg.buttonsResponseMessage?.selectedButtonId ||
    msg.listResponseMessage?.singleSelectReply?.selectedRowId ||
    msg.templateButtonReplyMessage?.selectedId ||
    ''
  );
}

/** Media node + stream type, if the message carries downloadable media. */
function mediaOf(message) {
  const msg = unwrap(message);
  if (msg.imageMessage) return { type: 'image', node: msg.imageMessage, mimetype: msg.imageMessage.mimetype };
  if (msg.videoMessage) return { type: 'video', node: msg.videoMessage, mimetype: msg.videoMessage.mimetype };
  if (msg.audioMessage) return { type: 'audio', node: msg.audioMessage, mimetype: msg.audioMessage.mimetype };
  if (msg.documentMessage) return { type: 'document', node: msg.documentMessage, mimetype: msg.documentMessage.mimetype };
  if (msg.stickerMessage) return { type: 'sticker', node: msg.stickerMessage, mimetype: msg.stickerMessage.mimetype };
  return null;
}

async function download(node, type) {
  const stream = await downloadContentFromMessage(node, type);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** Every identifier a participant record can be known by (phone JID, LID, alt fields). */
function participantIds(p) {
  return [p?.id, p?.jid, p?.lid, p?.phoneNumber, p?.pn]
    .map(bare)
    .filter(Boolean);
}

/** Normalised bare number of any participant record. */
function participantNumber(p) {
  return bare(p?.id || p?.jid || p?.lid || p?.phoneNumber || '');
}

/** Every identifier the bot account is known by (phone number AND LID). */
function selfIds(sock) {
  const me = sock?.authState?.creds?.me || {};
  return new Set(
    [
      sock?.user?.id, sock?.user?.lid, sock?.user?.phoneNumber, sock?.user?.jid,
      me.id, me.lid, me.phoneNumber,
      sock?.sessionPhone,
    ].map(bare).filter(Boolean)
  );
}

const isSelf = (sock, number) => selfIds(sock).has(bare(number));

/** Group metadata lookup that never throws. */
async function groupMeta(sock, chat) {
  try {
    if (typeof global.getGroupMeta === 'function') return (await global.getGroupMeta(sock, chat)) || {};
    return (await sock.groupMetadata(chat)) || {};
  } catch {
    return {};
  }
}

function findParticipant(meta, number) {
  const n = bare(number);
  if (!n) return null;
  return (meta?.participants || []).find((p) => participantIds(p).includes(n)) || null;
}

/** The bot's own participant record in a group, matched on phone number or LID. */
function findSelf(sock, meta) {
  const ids = selfIds(sock);
  return (meta?.participants || []).find((p) => participantIds(p).some((x) => ids.has(x))) || null;
}

function isAdminParticipant(p) {
  return p?.admin === 'admin' || p?.admin === 'superadmin';
}

/**
 * Is the bot a group admin?  Returns { admin, known }.
 * known=false means we could not find ourselves in the member list at all
 * (metadata failed / stale), so callers should TRY the action instead of
 * wrongly claiming "I am not an admin".
 */
async function botAdminStatus(sock, chat, { fresh = false } = {}) {
  if (fresh) { try { global.invalidateGroupCache?.(chat); } catch { /* ignore */ } }
  let meta = await groupMeta(sock, chat);
  let self = findSelf(sock, meta);
  if (!self && !fresh) {
    // cached copy may be stale or empty — look again once, bypassing the cache
    try { global.invalidateGroupCache?.(chat); } catch { /* ignore */ }
    meta = await groupMeta(sock, chat);
    self = findSelf(sock, meta);
  }
  return { admin: isAdminParticipant(self), known: !!self, meta };
}

async function isBotAdmin(sock, chat) {
  return (await botAdminStatus(sock, chat)).admin;
}

module.exports = {
  bare, isGroupJid, selfJid, dmJid, unwrap, textOf, mediaOf, download,
  participantNumber, participantIds, selfIds, isSelf, groupMeta, findParticipant, findSelf,
  isAdminParticipant, botAdminStatus, isBotAdmin,
  jidNormalizedUser,
};
