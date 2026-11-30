'use strict';
// ============================================================
//  lib/menuMedia.js  —  menu image / video storage
//
//  `.setmenu image` and the portal both need a picture the bot can
//  attach without downloading it on every menu call. Files uploaded
//  from WhatsApp or the portal live in media/menu/, URLs are cached
//  in memory.
// ============================================================

const fs = require('fs');
const path = require('path');
const axios = require('axios');

const DIR = path.join(__dirname, '..', 'media', 'menu');
const MAX_BYTES = 12 * 1024 * 1024;

fs.mkdirSync(DIR, { recursive: true });

function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { ext: 'png', mime: 'image/png' };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (buf.toString('ascii', 4, 8) === 'ftyp') return { ext: 'mp4', mime: 'video/mp4' };
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return { ext: 'gif', mime: 'image/gif' };
  return null;
}

function base(phone, kind) {
  return path.join(DIR, `${String(phone).replace(/\D/g, '')}-${kind}`);
}

function clear(phone, kind) {
  let removed = 0;
  for (const ext of ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'mov', 'webm']) {
    const file = `${base(phone, kind)}.${ext}`;
    try { if (fs.existsSync(file)) { fs.unlinkSync(file); removed += 1; } } catch { /* ignore */ }
  }
  return removed;
}

const EXT_BY_MIME = {
  'image/jpeg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/png': { ext: 'png', mime: 'image/png' },
  'image/webp': { ext: 'webp', mime: 'image/webp' },
  'image/gif': { ext: 'gif', mime: 'image/gif' },
  'video/mp4': { ext: 'mp4', mime: 'video/mp4' },
  'video/webm': { ext: 'webm', mime: 'video/webm' },
  'video/quicktime': { ext: 'mov', mime: 'video/quicktime' },
};

function save(phone, kind, buffer, declaredMime) {
  if (!buffer?.length) throw new Error('Empty file');
  if (buffer.length > MAX_BYTES) throw new Error('File is larger than 12 MB');

  // Magic bytes first; fall back to the mimetype WhatsApp reported (some
  // platforms deliver HEIC-ish or re-wrapped payloads we cannot sniff).
  const info = sniff(buffer) || EXT_BY_MIME[String(declaredMime || '').split(';')[0].trim().toLowerCase()];
  if (!info) throw new Error('That file is not a supported image or video');
  if (kind === 'image' && !info.mime.startsWith('image/')) throw new Error('That is not an image');
  if (kind === 'video' && !info.mime.startsWith('video/')) throw new Error('That is not a video');

  clear(phone, kind);
  const file = `${base(phone, kind)}.${info.ext}`;
  fs.writeFileSync(file, buffer);
  return { file: path.basename(file), mime: info.mime, size: buffer.length };
}

function local(phone, kind) {
  for (const ext of ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'mov', 'webm']) {
    const file = `${base(phone, kind)}.${ext}`;
    if (fs.existsSync(file)) {
      try {
        const buffer = fs.readFileSync(file);
        return { buffer, mime: sniff(buffer)?.mime || (kind === 'image' ? 'image/jpeg' : 'video/mp4') };
      } catch { return null; }
    }
  }
  return null;
}

const urlCache = new Map();

async function fromUrl(url) {
  if (!/^https?:\/\//i.test(String(url || ''))) return null;
  const hit = urlCache.get(url);
  if (hit) return hit;
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 30000,
    maxContentLength: MAX_BYTES,
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ApexMDBot/6.0)' },
  });
  const buffer = Buffer.from(res.data);
  if (!buffer.length) return null;
  const info = sniff(buffer);
  const entry = { buffer, mime: info?.mime || res.headers['content-type'] || null };
  if (urlCache.size > 6) urlCache.delete(urlCache.keys().next().value);
  urlCache.set(url, entry);
  return entry;
}

/** Best media available for a session: uploaded file > URL. */
async function resolve(phone, kind, settings) {
  const disk = local(phone, kind);
  if (disk) return disk;
  const url = kind === 'image' ? settings?.imageUrl : settings?.videoUrl;
  try { return await fromUrl(url); } catch (err) {
    console.error(`[menuMedia] ${kind} download failed:`, err.message);
    return null;
  }
}

module.exports = { DIR, save, clear, local, resolve, fromUrl, sniff, MAX_BYTES };
