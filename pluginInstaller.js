'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const config = require('./config');
const { loadPlugins, plugins, PLUGIN_DIR } = require('./pluginStore');

const PLUGIN_ROOT = PLUGIN_DIR;
const MAX_PLUGIN_COUNT = 250;
const MAX_PLUGIN_BYTES = 2 * 1024 * 1024;
const CONCURRENCY = 5;
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;

function apiBase() {
  const configured = String(config.PLUGIN_SOURCE_URL || '').trim();
  if (!configured) throw new Error('PLUGIN_SOURCE_URL is not set.');
  let url;
  try { url = new URL(configured); } catch { throw new Error('PLUGIN_SOURCE_URL must be a valid URL.'); }
  if (url.protocol !== 'https:') throw new Error('PLUGIN_SOURCE_URL must use HTTPS.');
  return url.toString().replace(/\/+$/, '');
}

function apiGet(url) {
  const key = String(config.PLUGIN_API_KEY || '').trim();
  if (!key) throw new Error('PLUGIN_API_KEY is not set.');
  return axios.get(url, {
    responseType: 'json',
    timeout: 20000,
    maxContentLength: MAX_PLUGIN_BYTES,
    maxBodyLength: MAX_PLUGIN_BYTES,
    headers: { Accept: 'application/json', 'x-api-key': key },
  }).then((r) => r.data).catch((err) => {
    const status = err.response?.status;
    const data = err.response?.data;
    if (status === 401) throw new Error('Plugin backend rejected the API key (401). Check PLUGIN_API_KEY.');
    if (status) {
      let detail = data?.error ?? data?.message ?? data;
      if (detail && typeof detail === 'object') detail = JSON.stringify(detail);
      else if (typeof detail === 'string') detail = detail.replace(/\s+/g, ' ');
      throw new Error(`Plugin backend ${status} at ${url.replace(/^https?:\/\/[^/]+/, '')}: ${String(detail || err.message).slice(0, 300)}`);
    }
    throw new Error(`Cannot reach plugin backend: ${err.message}`);
  });
}

// Same hash GitHub uses for the "sha" of a file (git blob SHA-1).
function gitBlobSha(content) {
  const body = Buffer.from(content, 'utf8');
  return crypto.createHash('sha1')
    .update(`blob ${body.length}\0`)
    .update(body)
    .digest('hex');
}

function resolvePluginPath(category, filename) {
  if (!SAFE_NAME.test(category) || !SAFE_NAME.test(filename) || category === '..' || filename === '..' || !filename.endsWith('.js')) {
    throw new Error(`Rejected unsafe plugin path: ${category}/${filename}`);
  }
  const fullPath = path.resolve(PLUGIN_ROOT, category, filename);
  if (!fullPath.startsWith(`${PLUGIN_ROOT}${path.sep}`)) {
    throw new Error(`Rejected plugin path outside plugins/: ${category}/${filename}`);
  }
  return fullPath;
}

async function installPlugins() {
  const base = apiBase();
  const manifest = await apiGet(`${base}/api/manifest`);
  if (!manifest || !Array.isArray(manifest.plugins)) {
    throw new Error('Plugin manifest is missing or has an unsupported format.');
  }
  if (manifest.plugins.length > MAX_PLUGIN_COUNT) {
    throw new Error(`Plugin manifest exceeds the ${MAX_PLUGIN_COUNT}-file limit.`);
  }

  const items = manifest.plugins.map((item) => ({
    item,
    fullPath: resolvePluginPath(String(item.category), String(item.filename)),
  }));

  // Download + verify everything first; write nothing unless all pass.
  const downloads = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      const { item, fullPath } = items[i];
      const data = await apiGet(`${base}/api/plugins/${encodeURIComponent(item.category)}/${encodeURIComponent(item.filename)}`);
      const content = String(data?.content ?? '');
      if (!content) throw new Error(`Empty plugin: ${item.path}`);
      if (item.sha && gitBlobSha(content) !== item.sha) {
        throw new Error(`Checksum mismatch for ${item.path}; no plugin files were installed.`);
      }
      downloads[i] = { fullPath, content, path: item.path };
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));

  const staged = [];
  try {
    for (const file of downloads) {
      fs.mkdirSync(path.dirname(file.fullPath), { recursive: true });
      const tempPath = `${file.fullPath}.download-${process.pid}`;
      fs.writeFileSync(tempPath, file.content, 'utf8');
      staged.push({ ...file, tempPath });
    }
    for (const file of staged) fs.renameSync(file.tempPath, file.fullPath);
  } catch (error) {
    for (const file of staged) { try { fs.unlinkSync(file.tempPath); } catch {} }
    throw new Error(`Could not save plugin files: ${error.message}`);
  }

  loadPlugins();
  return { installed: downloads.length, total: manifest.plugins.length, commands: plugins.size };
}

module.exports = { installPlugins };
