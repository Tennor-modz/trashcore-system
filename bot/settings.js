'use strict';
// ============================================================
//  Session-scoped settings with a small cache.
//  Group keys are global (shared between sessions); every other
//  key is namespaced by the bot's own number — the same scheme
//  command.js and the plugins use.
// ============================================================

const NodeCache = require('node-cache');
const { getSetting, setSetting, deleteSetting } = require('../database');
const { GROUP_KEY_PREFIXES, scopedKey: scope, normalizeNumber } = require('../lib/settingsKeys');

const cache = new NodeCache({ stdTTL: 30, checkperiod: 15 });

function botNumberOf(sock, fallbackPhone = '') {
  // The paired number is the stable identity. WhatsApp LIDs can differ from
  // it, and using the LID here would split every setting into two keys.
  if (sock?.sessionPhone) return String(sock.sessionPhone);
  if (fallbackPhone) return String(fallbackPhone);
  try {
    if (sock?.user?.id) return normalizeNumber(sock.user.id);
  } catch { /* ignore */ }
  return '';
}

const scopedKey = (botNumber, key) => scope(botNumber, key);

function get(botNumber, key, def = null) {
  const k = scopedKey(botNumber, key);
  const hit = cache.get(k);
  if (hit !== undefined) return hit;
  const val = getSetting(k, def);
  cache.set(k, val);
  return val;
}

function set(botNumber, key, val) {
  const k = scopedKey(botNumber, key);
  cache.del(k);
  setSetting(k, val);
  return val;
}

function remove(botNumber, key) {
  const k = scopedKey(botNumber, key);
  cache.del(k);
  deleteSetting(k);
}

function invalidate(key) {
  if (key) cache.del(key);
  cache.flushAll();
}

// Expose to plugins (they call global.invalidateSettingCache)
global.invalidateSettingCache = invalidate;
global.setSetting = (k, v) => { cache.flushAll(); return setSetting(k, v); };

// ── feature normalisation ───────────────────────────────────
// Older versions stored a bare boolean (`antilink_<jid>: true`).
// Everything reads through this so both shapes keep working.
function normalizeFeature(raw, { type = 'bool', modes = [], fallbackMode = 'revert' } = {}) {
  if (raw === true) return { enabled: true, mode: modes[0] || fallbackMode };
  if (raw === false || raw === null || raw === undefined) return { enabled: false, mode: fallbackMode };
  if (typeof raw === 'object') {
    const mode = modes.includes(raw.mode) ? raw.mode : (raw.mode || fallbackMode);
    return { enabled: !!raw.enabled, mode };
  }
  if (type === 'bool') return { enabled: !!raw, mode: fallbackMode };
  return { enabled: false, mode: fallbackMode };
}

function groupFeature(chat, name, def = false) {
  const { GROUP_FEATURES } = require('./features');
  const meta = GROUP_FEATURES[name] || { type: 'bool', modes: [] };
  return normalizeFeature(getSetting(`${name}_${chat}`, def), {
    type: meta.type,
    modes: meta.modes || [],
    fallbackMode: meta.type === 'mode' ? (meta.modes?.[0] || 'revert') : 'revert',
  });
}

/** Member tag for a group (falls back to the session default). */
function memberTag(chat, botNumber) {
  const groupTag = getSetting(`memberTag_${chat}`, '');
  if (groupTag) return String(groupTag);
  return String(get(botNumber, 'memberTag', '') || '');
}

module.exports = {
  get, set, remove, invalidate, botNumberOf, scopedKey, normalizeNumber,
  normalizeFeature, groupFeature, memberTag, GROUP_KEY_PREFIXES, cache,
};
