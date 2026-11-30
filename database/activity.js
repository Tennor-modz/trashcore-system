'use strict';
// ============================================================
//  database/activity.js  —  per-group message counters
//
//  Kept out of database/settings.json on purpose: that file is
//  rewritten on every write, and a busy group would rewrite it
//  hundreds of times a minute. This store keeps everything in
//  memory and flushes to disk at most once every few seconds.
//
//  Shape:  { "<groupJid>": { total, since, members: { "<jid>": { n, last, name } } } }
// ============================================================

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'activity.json');
const MAX_MEMBERS_PER_GROUP = 600;
const FLUSH_MS = 8000;

let data = null;
let dirty = false;
let timer = null;

function load() {
  if (data) return data;
  try {
    data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!data || typeof data !== 'object') data = {};
  } catch {
    data = {};
  }
  return data;
}

function flush() {
  if (!dirty || !data) return;
  dirty = false;
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, FILE);
  } catch (err) {
    console.error('[activity] save failed:', err.message);
  }
}

function schedule() {
  dirty = true;
  if (timer) return;
  timer = setTimeout(() => { timer = null; flush(); }, FLUSH_MS);
  timer.unref?.();
}

function record(chat, jid, name) {
  if (!chat || !jid) return;
  const db = load();
  const g = db[chat] || (db[chat] = { total: 0, since: Date.now(), members: {} });
  g.total = (g.total || 0) + 1;
  const m = g.members[jid] || (g.members[jid] = { n: 0, last: 0, name: '' });
  m.n += 1;
  m.last = Date.now();
  if (name) m.name = String(name).slice(0, 40);

  const ids = Object.keys(g.members);
  if (ids.length > MAX_MEMBERS_PER_GROUP) {
    ids.sort((a, b) => (g.members[a].last || 0) - (g.members[b].last || 0));
    for (const id of ids.slice(0, ids.length - MAX_MEMBERS_PER_GROUP)) delete g.members[id];
  }
  schedule();
}

function group(chat) {
  const db = load();
  return db[chat] || { total: 0, since: Date.now(), members: {} };
}

function ranking(chat) {
  const g = group(chat);
  return Object.entries(g.members || {})
    .map(([jid, v]) => ({ jid, count: v.n || 0, last: v.last || 0, name: v.name || '' }))
    .sort((a, b) => b.count - a.count || b.last - a.last);
}

function reset(chat) {
  const db = load();
  delete db[chat];
  schedule();
}

function total(chat) {
  return group(chat).total || 0;
}

process.on('exit', () => { try { flush(); } catch { /* ignore */ } });
process.on('SIGINT', () => { try { flush(); } catch { /* ignore */ } });
process.on('SIGTERM', () => { try { flush(); } catch { /* ignore */ } });

module.exports = { record, group, ranking, reset, total, flush, FILE };
