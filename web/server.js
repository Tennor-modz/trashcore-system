// ============================================================
//  APEX MD — Express status dashboard
//  Serves a live HTML page with bot + VPS stats
// ============================================================

const express = require('express');
const os      = require('os');
const path    = require('path');
const fs      = require('fs');
const config  = require('../config');

// deployment timestamp — written once on first boot
const DEPLOY_FILE = path.join(__dirname, '.deployed');
if (!fs.existsSync(DEPLOY_FILE)) {
  fs.writeFileSync(DEPLOY_FILE, new Date().toISOString());
}
const deployedAt = new Date(fs.readFileSync(DEPLOY_FILE, 'utf8').trim());

// ─── disk usage (no extra dep) ───────────────────────────────
function diskUsage() {
  try {
    const { execSync } = require('child_process');
    const out = execSync("df -k / | tail -1", { encoding: 'utf8' }).trim().split(/\s+/);
    const total = parseInt(out[1]) * 1024;
    const used  = parseInt(out[2]) * 1024;
    return { total, used, pct: Math.round((used / total) * 100) };
  } catch {
    return { total: 0, used: 0, pct: 0 };
  }
}

// ─── CPU sampling ────────────────────────────────────────────
let lastCpu = os.cpus().map(c => c.times);
function cpuPercent() {
  const now = os.cpus().map(c => c.times);
  let idle = 0, total = 0;
  now.forEach((t, i) => {
    const p = lastCpu[i] || t;
    idle  += t.idle - p.idle;
    total += (t.user + t.nice + t.sys + t.idle + t.irq) -
             (p.user + p.nice + p.sys + p.idle + p.irq);
  });
  lastCpu = now;
  return total > 0 ? Math.round((1 - idle / total) * 100) : 0;
}

function fmtBytes(b) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(1)} ${u[i]}`;
}

function startWebServer(port = config.WEB_PORT || 3000) {
  const app = express();
  app.use(express.static(path.join(__dirname, 'public')));

  app.get('/api/stats', (req, res) => {
    const mem  = { total: os.totalmem(), free: os.freemem() };
    const disk = diskUsage();
    res.json({
      bot: {
        name:    config.BOT_NAME || 'APEX MD',
        uptime:  Date.now() - (global.botStartTime || Date.now()),
        online:  !!global.botStartTime,
        number:  global.botNumber || null,
        plugins: global.pluginCount || 0,
      },
      vps: {
        hostname: os.hostname(),
        platform: `${os.type()} ${os.release()} (${os.arch()})`,
        cpuModel: os.cpus()[0]?.model || 'unknown',
        cpuCores: os.cpus().length,
        cpuPct:   cpuPercent(),
        load:     os.loadavg().map(n => +n.toFixed(2)),
        mem:      { total: mem.total, used: mem.total - mem.free, pct: Math.round(((mem.total - mem.free) / mem.total) * 100) },
        disk,
        uptime:   os.uptime() * 1000,
      },
      meta: {
        deployedAt: deployedAt.toISOString(),
        creator:    config.CREATOR || 'Drex',
      },
      ts: Date.now(),
    });
  });

  app.listen(port, () => {
    console.log(`  »  [WEB]  Dashboard running at http://localhost:${port}`);
  });
}

module.exports = { startWebServer };
