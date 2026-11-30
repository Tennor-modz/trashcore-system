// ============================================================
//  APEX MD — modular command loader
//  pluginStore.js  |  Plugin loader for merged plugin files
// ============================================================

const fs    = require('fs');
const path  = require('path');
const chalk = require('chalk');

const plugins = new Map();

// Installed plugins live here (created automatically): node_modules/system/plugins
const PLUGIN_DIR = path.join(__dirname, 'node_modules', 'system', 'plugins');
fs.mkdirSync(PLUGIN_DIR, { recursive: true });


// ─── relative-require shim ──────────────────────────────────
// Plugins are written as if they live in <bot>/plugins/<category>/file.js, so
// they use require('../../config'), require('../../bot/settings'), etc.
// They now live in node_modules/system/plugins, so when a relative require
// from a plugin file fails, retry it against the original <bot>/plugins/ layout.
const Module = require('module');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  try {
    return origResolve.call(this, request, parent, ...rest);
  } catch (err) {
    const from = parent && parent.filename;
    if (
      err.code === 'MODULE_NOT_FOUND' &&
      from && request.startsWith('.') &&
      from.startsWith(PLUGIN_DIR + path.sep)
    ) {
      const virtualDir = path.join(__dirname, 'plugins', path.dirname(path.relative(PLUGIN_DIR, from)));
      return origResolve.call(this, path.resolve(virtualDir, request), parent, ...rest);
    }
    throw err;
  }
};

// ─── banner ─────────────────────────────────────────────────

function printBanner() {
  console.log('\n' + chalk.bold.cyanBright('╔══════════════════════════════════════╗'));
  console.log(chalk.bold.cyanBright('║') + chalk.bold.whiteBright('          ⚡  APEX MD BOT  ⚡          ') + chalk.bold.cyanBright('║'));
  console.log(chalk.bold.cyanBright('╚══════════════════════════════════════╝') + '\n');
}

// ─── load a single merged file ──────────────────────────────

function loadPluginFile(relativePath) {
  const pluginPath = path.join(PLUGIN_DIR, relativePath);
  let loaded = 0;

  try {
    delete require.cache[require.resolve(pluginPath)];
    const exported = require(pluginPath);

    // Support both: module.exports = [...] and module.exports = {}
    const items = Array.isArray(exported) ? exported : [exported];

    const category = path.dirname(relativePath).split('/').pop();

    for (const plugin of items) {
      if (!plugin || !plugin.command || !plugin.run) continue;

      const cmds = Array.isArray(plugin.command) ? plugin.command : [plugin.command];

      cmds.forEach(cmd => {
        plugins.set(cmd.toLowerCase(), {
          ...plugin,
          category: plugin.category || category,
          __file: relativePath
        });
      });

      loaded++;
    }

    return loaded;
  } catch (e) {
    console.log(chalk.red(`  ✖ Failed loading: ${relativePath}`));
    console.error(chalk.red('    ' + e.message));
    return 0;
  }
}

// ─── walk directories ───────────────────────────────────────

function walkPlugins(dir, baseDir = dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkPlugins(full, baseDir);
    if (entry.isFile() && entry.name.endsWith('.js')) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      loadPluginFile(rel);
    }
  }
}

// ─── main load ──────────────────────────────────────────────

function loadPlugins() {
  plugins.clear();

  printBanner();

  const dir = PLUGIN_DIR;
  fs.mkdirSync(dir, { recursive: true });

  // Count subfolders
  const subfolders = fs.readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isDirectory())
    .map(e => e.name);

  // Load all plugin files
  walkPlugins(dir);

  // ─── startup summary ─────────────────────────────────────
  console.log(chalk.greenBright('  ✅ Plugins loaded successful'));
  console.log(chalk.cyanBright(`  📦 Commands loaded: ${chalk.bold.whiteBright(plugins.size)}`));

  // Show per-folder breakdown
  const byFolder = {};
  for (const [, plugin] of plugins) {
    const folder = path.dirname(plugin.__file).split('/').pop();
    byFolder[folder] = (byFolder[folder] || 0) + 1;
  }

  for (const [folder, count] of Object.entries(byFolder)) {
    console.log(chalk.dim(`     • ${folder}: ${count} command${count !== 1 ? 's' : ''}`));
  }

  console.log(chalk.cyanBright(`  📁 Files loaded: ${chalk.bold.whiteBright(subfolders.length)}`));
  console.log(chalk.dim(`     [${subfolders.join(', ')}]`));
  console.log('');
}

// ─── hot-reload watcher ─────────────────────────────────────

function watchPlugins() {
  const dir = PLUGIN_DIR;
  fs.mkdirSync(dir, { recursive: true });

  // Use chokidar if available, fallback to fs.watch
  let watcher;
  try {
    const chokidar = require('chokidar');
    watcher = chokidar.watch(dir, { ignoreInitial: true, persistent: true });

    watcher.on('change', file => handleChange(file, dir));
    watcher.on('add',    file => handleChange(file, dir));
    watcher.on('unlink', file => handleRemove(file, dir));
  } catch {
    // Fallback: built-in fs.watch
    fs.watch(dir, { recursive: true }, (_, filename) => {
      if (!filename || !filename.endsWith('.js')) return;
      const file = filename.replace(/\\/g, '/');
      const full = path.join(dir, file);
      console.log(chalk.yellow(`  🔄 Plugin change: ${file}`));
      for (const [cmd, data] of plugins.entries()) {
        if (data.__file === file) plugins.delete(cmd);
      }
      if (fs.existsSync(full)) loadPluginFile(file);
      else console.log(chalk.red(`  🗑 Removed: ${file}`));
    });
  }
}

function handleChange(file, dir) {
  if (!file.endsWith('.js')) return;
  const rel = path.relative(path.join(dir), file).replace(/\\/g, '/');
  console.log(chalk.yellow(`  🔄 Plugin change: ${rel}`));
  for (const [cmd, data] of plugins.entries()) {
    if (data.__file === rel) plugins.delete(cmd);
  }
  loadPluginFile(rel);
}

function handleRemove(file, dir) {
  if (!file.endsWith('.js')) return;
  const rel = path.relative(path.join(dir), file).replace(/\\/g, '/');
  for (const [cmd, data] of plugins.entries()) {
    if (data.__file === rel) plugins.delete(cmd);
  }
  console.log(chalk.red(`  🗑 Removed: ${rel}`));
}

// ─── exports ────────────────────────────────────────────────

module.exports = { plugins, loadPlugins, watchPlugins, PLUGIN_DIR };
