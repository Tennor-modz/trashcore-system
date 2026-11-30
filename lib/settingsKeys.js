'use strict';
// ============================================================
//  lib/settingsKeys.js
//  One list of "group scoped" setting prefixes.
//
//  Group keys are stored globally as `<prefix><groupJid>` so every
//  session that is a member of that group sees the same automation
//  state. Everything else is namespaced by the bot's own number.
//
//  command.js, bot/settings.js and the portal all read from here so
//  a new key can never be scoped differently in two places.
// ============================================================

const GROUP_KEY_PREFIXES = [
  'welcome_',
  'goodbye_',
  'antilink_',
  'antilinkgc_',
  'warn_',
  'antipromote_',
  'antidemote_',
  'antitag_',
  'antisticker_',
  'antimention_',
  'antibadword_',
  'memberTag_',
  'stickerCmd_',
];

const isGroupKey = (key) => GROUP_KEY_PREFIXES.some((p) => String(key).startsWith(p));

const scopedKey = (botNumber, key) => (isGroupKey(key) ? String(key) : (botNumber ? `${botNumber}:${key}` : String(key)));

const normalizeNumber = (jid) => (jid ? String(jid).split('@')[0].split(':')[0] : '');

module.exports = { GROUP_KEY_PREFIXES, isGroupKey, scopedKey, normalizeNumber };
