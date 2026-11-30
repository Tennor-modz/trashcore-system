'use strict';

function parseOwnerNumbers(value = '') {
  return [...new Set(String(value)
    .split(',')
    .map((number) => number.replace(/\D/g, ''))
    .filter(Boolean))];
}

module.exports = {
  // ─── identity ──────────────────────────────────────────────
  BOT_NAME:   process.env.BOT_NAME   || 'Apex MD',
  VERSION:    process.env.VERSION    || '6.0.0',
  PACK_NAME:  process.env.PACK_NAME  || 'Apex MD',
  AUTHOR:     process.env.AUTHOR     || 'Apex MD',
  CREATOR:    process.env.CREATOR    || 'Drex',

  // ─── command ───────────────────────────────────────────────
  PREFIX:     process.env.PREFIX     || '.',
  OWNER:      parseOwnerNumbers(process.env.OWNER_NUMBERS),

  // ─── session ───────────────────────────────────────────────
  SESSION_ID:  process.env.SESSION_ID || '',
  // base URL of the pairing service; the bot claims short IDs from
  // `${SESSION_API}/session/<ID>` on first boot
  SESSION_API: process.env.SESSION_API || 'https://pairing.drexapp.space',

  // ─── plugin manager ────────────────────────────────────────
  PLUGIN_SOURCE_URL: process.env.PLUGIN_SOURCE_URL || 'https://plugin-manager.drexapp.space',
  PLUGIN_API_KEY:    process.env.PLUGIN_API_KEY    || 'f432593ac93b76936f31fe3919e3258b8608567f4a92e7070563285ccbc23785',

  // ─── web dashboard ─────────────────────────────────────────
  WEB_PORT:   Number(process.env.WEB_PORT) || 3000,
};
