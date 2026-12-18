'use strict';

// With --fresh: update the somu-kit Claude Code plugins in every account
// folder that has them (pluginConfigDirs), at user scope and at this
// workspace's local or project scope. Without it a workspace can run on
// plugins one or more commits behind the skills this installer just wrote.
// Non-fatal: a failure prints the command to run by hand.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { pluginConfigDirs } = require('./install');

// Claude Code records projectPath as given; the workspace may be reached
// through a symlink (macOS /var -> /private/var), so compare real paths.
const real = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

function somuInstalls(dir, cwd) {
  let data;
  try { data = JSON.parse(fs.readFileSync(path.join(dir, 'plugins', 'installed_plugins.json'), 'utf8')); } catch { return []; }
  const found = [];
  for (const [name, entries] of Object.entries(data.plugins || {})) {
    if (!name.endsWith('@somu-kit')) continue;
    for (const entry of [].concat(entries)) {
      const here = entry.projectPath && real(entry.projectPath) === real(cwd);
      if (entry.scope === 'user' || (here && ['local', 'project'].includes(entry.scope))) found.push({ name, scope: entry.scope });
    }
  }
  return found;
}

function updatePlugins({ cwd, dryRun, home = os.homedir(), env = process.env }) {
  const lines = [];
  for (const dir of pluginConfigDirs(home, env)) {
    const installs = somuInstalls(dir, cwd);
    if (!installs.length) continue;
    // The default account reads ~/.claude.json only with CLAUDE_CONFIG_DIR unset.
    const runEnv = { ...env };
    if (dir === path.resolve(home, '.claude')) delete runEnv.CLAUDE_CONFIG_DIR;
    else runEnv.CLAUDE_CONFIG_DIR = dir;
    const label = dir.startsWith(home + path.sep) ? '~' + dir.slice(home.length) : dir;
    const run = args => {
      if (dryRun) return { ok: true };
      const result = spawnSync('claude', args, { cwd, env: runEnv, encoding: 'utf8', timeout: 180000 });
      return { ok: result.status === 0, missing: result.error && result.error.code === 'ENOENT' };
    };
    const marketplace = run(['plugin', 'marketplace', 'update', 'somu-kit']);
    if (marketplace.missing) return ['! claude is not on PATH; somu-kit plugins not updated'];
    if (!marketplace.ok) {
      lines.push(`! ${label}: marketplace update failed; run: claude plugin marketplace update somu-kit`);
      continue;
    }
    for (const { name, scope } of installs) {
      lines.push(run(['plugin', 'update', name, '--scope', scope]).ok
        ? `${label}: ${name} (${scope})`
        : `! ${label}: ${name} (${scope}) failed; run: claude plugin update ${name} --scope ${scope}`);
    }
  }
  return lines;
}

module.exports = { updatePlugins, somuInstalls };
