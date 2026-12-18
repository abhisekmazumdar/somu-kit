'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { writer, agentToml, localOverrides } = require('../bin/install');
const { installExternal } = require('../bin/external-skills');

const { src, skillNames, listFiles } = require('./layout');
function workspace(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "drupal toolkit 'test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}
function put(cwd, name, text) {
  fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
  fs.writeFileSync(path.join(cwd, name), text);
}
function read(cwd, name) { return fs.readFileSync(path.join(cwd, name), 'utf8'); }
function setup(cwd, ...args) {
  const result = spawnSync(process.execPath, [src('bin/setup.js'), '--yes', '--skip-external', ...args], { cwd, encoding: 'utf8', timeout: 15000, env: { ...process.env, DRUPAL_CONTRIB_LOCAL: path.join(cwd, '.no-local.json') } });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result.stdout;
}

for (const target of ['claude-code', 'codex', 'both']) {
  test(`fresh ${target} install and idempotent update`, t => {
    const cwd = workspace(t);
    fs.mkdirSync(path.join(cwd, 'web'));
    put(cwd, '.ddev/config.yaml', 'name: contribution\n');
    setup(cwd, '--target', target);
    const context = read(cwd, '.drupal-contrib/context.md');
    assert.match(context, /contribution\.ddev\.site/);
    assert.doesNotMatch(context, /\{\{[A-Z_]+\}\}/);
    assert.equal(fs.existsSync(path.join(cwd, 'CLAUDE.md')), target !== 'codex');
    assert.equal(fs.existsSync(path.join(cwd, 'AGENTS.md')), target !== 'claude-code');
    if (target !== 'codex') {
      const settings = JSON.parse(read(cwd, '.claude/settings.json'));
      assert.equal(settings.mcpServers, undefined);
      assert.deepEqual(Object.keys(JSON.parse(read(cwd, '.mcp.json')).mcpServers), ['drupalorg-cli', 'tresbien']);
      const cmd = settings.hooks.PreToolUse[0].hooks[0].command;
      // Validate executable hook registration even in a path containing spaces/quotes.
      const hook = spawnSync('bash', ['-c', cmd], { input: JSON.stringify({ tool_input: { command: 'git -C module reset --hard' } }), encoding: 'utf8' });
      assert.equal(hook.status, 2, hook.stderr);
    }
    if (target !== 'claude-code') {
      const parse = spawnSync('python3', ['-c', 'import pathlib,tomllib; root=pathlib.Path(".codex"); files=list(root.rglob("*.toml")); assert len(files)==4; [tomllib.loads(p.read_text()) for p in files]'], { cwd, encoding: 'utf8' });
      assert.equal(parse.status, 0, parse.stderr);
      assert.match(read(cwd, '.agents/skills/drupal-clone-contrib/agents/openai.yaml'), /allow_implicit_invocation: false/);
      const tester = read(cwd, '.codex/agents/drupal-e2e-tester.toml');
      assert.match(tester, /Never create, edit, or delete module code/);
      assert.match(tester, /write output files where the procedure permits/);
      assert.doesNotMatch(tester, /edit existing files where the procedure permits|delegate work to native subagents/);
      assert.doesNotMatch(tester, /You may only use these tools/);
      const hooks = JSON.parse(read(cwd, '.codex/hooks.json'));
      assert.equal(hooks.hooks.PreToolUse[0].matcher, '^Bash$');
    }
    const before = read(cwd, '.drupal-contrib/install.json');
    setup(cwd);
    assert.equal(read(cwd, '.drupal-contrib/install.json'), before);
  });
}

test('dry run changes nothing and does not download external skills', t => {
  const cwd = workspace(t);
  const result = spawnSync(process.execPath, [src('bin/setup.js'), '--target', 'both', '--dry-run'], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(cwd), []);
  assert.match(result.stdout, /Preview only/);
});

test('detects custom and empty docroots plus version strings from DDEV YAML', t => {
  const cwd = workspace(t);
  put(cwd, 'cms/.ddev/config.yaml', [
    'name: "cms-demo" # project name',
    'type: drupal11',
    'docroot: "docroot/"',
    'php_version: "8.3"',
    'database:',
    '  type: mariadb',
    '  version: 10.10',
    '',
  ].join('\n'));
  put(cwd, 'legacy/.ddev/config.yaml', 'name: legacy-demo\ntype: drupal10\ndocroot: ""\n');
  setup(cwd, '--target', 'both');
  const { sites } = JSON.parse(read(cwd, '.drupal-contrib/install.json')).vars;
  assert.equal(sites.cms.drupalWebroot, 'cms/docroot');
  assert.equal(sites.cms.phpVersion, '8.3');
  assert.equal(sites.cms.mariadbVersion, '10.10');
  assert.equal(sites.legacy.drupalWebroot, 'legacy');
  const context = read(cwd, '.drupal-contrib/context.md');
  assert.match(context, /cms-demo \| https:\/\/cms-demo\.ddev\.site \| cms\/docroot\/ \| 8\.3 \| 10\.10/);
});

test('refreshes a previously guessed DDEV docroot and keeps saved answers', t => {
  const cwd = workspace(t);
  fs.mkdirSync(path.join(cwd, 'web'));
  setup(cwd);
  const file = '.drupal-contrib/install.json';
  const state = JSON.parse(read(cwd, file));
  const name = state.vars.defaultSite;
  const saved = { ddevProject: 'custom-name', siteUrl: 'https://custom.example', phpVersion: '8.2', mariadbVersion: '10.6' };
  Object.assign(state.vars.sites[name], saved);
  put(cwd, file, JSON.stringify(state));
  put(cwd, '.ddev/config.yaml', 'name: new-name\ntype: drupal11\ndocroot: ""\nphp_version: 8.3\ndatabase: {type: mariadb, version: "10.11"}\n');
  setup(cwd);
  const site = JSON.parse(read(cwd, file)).vars.sites[name];
  assert.deepEqual(site, { ...saved, drupalPath: '', drupalWebroot: '.', drupalSubdir: '.' });
});

test('migrates legacy single-site answers and can add Codex later', t => {
  const cwd = workspace(t);
  fs.mkdirSync(path.join(cwd, 'web'));
  put(cwd, '.claude/claude-skills.lock.json', JSON.stringify({ vars: { DDEV_PROJECT: 'saved', SITE_URL: 'https://saved.example', PHP_VERSION: '8.3', MARIADB_VERSION: '10.11', DRUPAL_WEBROOT: 'web' } }));
  setup(cwd);
  setup(cwd, '--target', 'codex');
  const state = JSON.parse(read(cwd, '.drupal-contrib/install.json'));
  assert.deepEqual(state.targets, ['claude-code', 'codex']);
  assert.equal(state.vars.sites[path.basename(cwd)].siteUrl, 'https://saved.example');
  assert.match(read(cwd, '.drupal-contrib/context.md'), /8\.3 \| 10\.11/);
  assert.ok(fs.existsSync(path.join(cwd, '.claude/claude-skills.lock.json')));
});

test('preserves multi-site defaults and existing configuration on migration', t => {
  const cwd = workspace(t);
  for (const name of ['drupal', 'cms']) fs.mkdirSync(path.join(cwd, name, 'web'), { recursive: true });
  put(cwd, '.claude/claude-skills.lock.json', JSON.stringify({ vars: { sites: { cms: { ddevProject: 'cms-demo', siteUrl: 'https://cms.example', phpVersion: '8.4', mariadbVersion: '11.8', drupalSubdir: 'cms' } }, defaultSite: 'cms' } }));
  put(cwd, '.claude/settings.json', '{"custom":true}\n');
  put(cwd, '.codex/config.toml', 'model = "user-choice"\n');
  setup(cwd, '--target', 'both');
  assert.match(read(cwd, '.drupal-contrib/context.md'), /\| cms \| ✓ \| cms-demo/);
  assert.equal(read(cwd, '.claude/settings.json'), '{"custom":true}\n');
  assert.equal(read(cwd, '.codex/config.toml'), 'model = "user-choice"\n');
  assert.ok(fs.existsSync(path.join(cwd, '.drupal-contrib/proposals/.codex/config.toml')));
});

test('preserves an AGENTS.md symlink and its target', t => {
  const cwd = workspace(t);
  put(cwd, 'CLAUDE.md', 'User instructions\n');
  fs.symlinkSync('CLAUDE.md', path.join(cwd, 'AGENTS.md'));
  const result = setup(cwd, '--target', 'both');
  assert.ok(fs.lstatSync(path.join(cwd, 'AGENTS.md')).isSymbolicLink());
  assert.equal(read(cwd, 'AGENTS.md'), 'User instructions\n');
  assert.match(result, /Manual integration required/);
});

test('localOverrides keep customized force-managed files and stash upstream as a proposal', t => {
  const cwd = workspace(t);
  const first = writer(cwd);
  first.forceWrite('.claude/agents/custom.md', 'v1');
  first.forceWrite('.claude/skills/tuned/SKILL.md', 'v1');
  first.forceWrite('.claude/skills/tuned/extra.md', 'v1');
  first.forceWrite('.claude/agents/plain.md', 'v1');
  put(cwd, '.claude/agents/custom.md', 'local');
  put(cwd, '.claude/skills/tuned/SKILL.md', 'local');
  put(cwd, '.claude/agents/plain.md', 'local');
  const second = writer(cwd, first.files, false, ['.claude/agents/custom.md', '.claude/skills/tuned/']);
  second.forceWrite('.claude/agents/custom.md', 'v2');
  second.forceWrite('.claude/skills/tuned/SKILL.md', 'v2');
  second.forceWrite('.claude/agents/plain.md', 'v2');
  assert.equal(read(cwd, '.claude/agents/custom.md'), 'local');
  assert.equal(read(cwd, '.drupal-contrib/proposals/.claude/agents/custom.md'), 'v2');
  assert.equal(read(cwd, '.claude/skills/tuned/SKILL.md'), 'local');
  assert.equal(read(cwd, '.claude/agents/plain.md'), 'v2', 'unlisted force-managed files still update');
  assert.ok(second.log.conflicts.some(line => line.startsWith('.claude/agents/custom.md (local override kept')));
  // Dropped upstream: an overridden path survives prune, an unlisted one doesn't.
  second.prune('.claude/skills/', new Set(['.claude/skills/tuned/SKILL.md']));
  assert.equal(read(cwd, '.claude/skills/tuned/extra.md'), 'v1');
  second.prune('.claude/agents/', new Set(['.claude/agents/custom.md']));
  assert.ok(!fs.existsSync(path.join(cwd, '.claude/agents/plain.md')));
  // A deliberately deleted override stays deleted; an unlisted one comes back.
  fs.rmSync(path.join(cwd, '.claude/skills/tuned/SKILL.md'));
  fs.rmSync(path.join(cwd, '.claude/agents/custom.md'));
  const removed = writer(cwd, second.files, false, ['.claude/skills/tuned/']);
  removed.forceWrite('.claude/skills/tuned/SKILL.md', 'v3');
  removed.forceWrite('.claude/agents/custom.md', 'v3');
  assert.ok(!fs.existsSync(path.join(cwd, '.claude/skills/tuned/SKILL.md')));
  assert.ok(removed.log.conflicts.some(line => line.startsWith('.claude/skills/tuned/SKILL.md (local override: kept removed')));
  assert.equal(read(cwd, '.claude/agents/custom.md'), 'v3');
  // A first install of an overridden path still writes it.
  const fresh = writer(cwd, {}, false, ['.claude/skills/new/']);
  fresh.forceWrite('.claude/skills/new/SKILL.md', 'v1');
  assert.equal(read(cwd, '.claude/skills/new/SKILL.md'), 'v1');
  // An override that matches upstream exactly is just identical, no proposal.
  put(cwd, '.claude/agents/custom.md', 'v3');
  const third = writer(cwd, second.files, false, ['.claude/agents/custom.md']);
  third.forceWrite('.claude/agents/custom.md', 'v3');
  assert.deepEqual(third.log.conflicts, []);
});

test('localOverrides are validated and survive a setup re-run', t => {
  assert.deepEqual(localOverrides(undefined), []);
  assert.deepEqual(localOverrides(['./.claude/agents/x.md']), ['.claude/agents/x.md']);
  assert.throws(() => localOverrides('.claude/agents/x.md'), /array/);
  assert.throws(() => localOverrides(['../escape.md']), /inside the workspace/);
  assert.throws(() => localOverrides(['/abs.md']), /inside the workspace/);
  const cwd = workspace(t);
  fs.mkdirSync(path.join(cwd, 'web'));
  setup(cwd, '--target', 'claude-code');
  const agent = '.claude/agents/drupal-issue-agent.md';
  put(cwd, agent, 'project-specific agent');
  const lockPath = path.join(cwd, '.drupal-contrib/install.json');
  const lock = JSON.parse(read(cwd, '.drupal-contrib/install.json'));
  lock.localOverrides = [agent];
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2));
  const output = setup(cwd);
  assert.equal(read(cwd, agent), 'project-specific agent');
  assert.equal(read(cwd, `.drupal-contrib/proposals/${agent}`), read(cwd, '.drupal-contrib/agents/drupal-issue-agent.md').replaceAll('<skills-root>/', '.claude/skills/'));
  assert.match(output, /local override kept/);
  assert.deepEqual(JSON.parse(read(cwd, '.drupal-contrib/install.json')).localOverrides, [agent]);
});

test('copy installs rewrite plugin paths to where the copy lives', t => {
  const cwd = workspace(t);
  fs.mkdirSync(path.join(cwd, 'web'));
  setup(cwd, '--target', 'both');
  const installed = ['.claude', '.agents', '.codex', '.drupal-contrib'].flatMap(root => fs.readdirSync(path.join(cwd, root), { recursive: true })
    .map(f => path.join(root, f)).filter(f => fs.statSync(path.join(cwd, f)).isFile()));
  for (const f of installed) assert.doesNotMatch(read(cwd, f), /CLAUDE_PLUGIN_ROOT/, f);
  assert.match(read(cwd, '.claude/skills/drupal-gitlab/SKILL.md'), /python3 \.claude\/skills\/drupal-gitlab\/create_mr\.py/);
  assert.match(read(cwd, '.agents/skills/drupal-gitlab/SKILL.md'), /python3 \.agents\/skills\/drupal-gitlab\/create_mr\.py/);
  assert.match(read(cwd, '.codex/agents/drupal-issue-agent.toml'), /\.agents\/skills\/drupal-gitlab\/references\/ci-failure-patterns\.md/);
  assert.match(read(cwd, '.drupal-contrib/agents/drupal-issue-agent.md'), /<skills-root>\/drupal-gitlab\/references\/ci-failure-patterns\.md/);
});

test('plugin mode leaves skills and agents to the plugins and approves their cached scripts', t => {
  const cwd = workspace(t);
  fs.mkdirSync(path.join(cwd, 'web'));
  setup(cwd, '--target', 'claude-code');
  put(cwd, '.claude/skills/my-own/SKILL.md', 'mine');
  const configDir = path.join(cwd, 'claude-config');
  const home = path.join(cwd, 'home');
  fs.mkdirSync(path.join(home, '.claude-work/plugins/marketplaces/somu-kit'), { recursive: true });
  fs.mkdirSync(path.join(home, '.claude-old/plugins'), { recursive: true });
  const run = (...args) => {
    const result = spawnSync(process.execPath, [src('bin/setup.js'), '--yes', '--skip-external', ...args], { cwd, encoding: 'utf8', timeout: 15000, env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: configDir, DRUPAL_CONTRIB_LOCAL: path.join(cwd, '.no-local.json') } });
    assert.equal(result.status, 0, result.stderr + result.stdout);
  };
  run('--plugins');
  const own = skillNames().filter(name => fs.existsSync(path.join(cwd, '.claude/skills', name)));
  assert.deepEqual(own, []);
  assert.equal(read(cwd, '.claude/skills/my-own/SKILL.md'), 'mine');
  assert.deepEqual(fs.existsSync(path.join(cwd, '.claude/agents')) ? fs.readdirSync(path.join(cwd, '.claude/agents')) : [], []);
  assert.ok(fs.existsSync(path.join(cwd, '.drupal-contrib/agents/drupal-issue-agent.md')));
  const allow = JSON.parse(read(cwd, '.claude/settings.json')).permissions.allow;
  assert.ok(allow.includes(`Bash(python3 ${configDir}/plugins/cache/somu-kit/drupal-contrib/*/skills/drupal-gitlab/create_mr.py *)`));
  assert.ok(allow.includes(`Bash(python3 ${configDir}/plugins/cache/somu-kit/drupal-contrib/*/skills/drupal-gitlab/watch_pipeline.py *)`));
  assert.ok(allow.includes(`Bash(python3 ${configDir}/plugins/cache/somu-kit/drupal/*/skills/drupal-coding-standards/ci_lint.py *)`));
  // Every account that may open the workspace, not only the installer's own.
  for (const dir of [path.join(home, '.claude'), path.join(home, '.claude-work')]) {
    assert.ok(allow.includes(`Bash(python3 ${dir}/plugins/cache/somu-kit/drupal-contrib/*/skills/drupal-gitlab/check_text.py *)`), dir);
  }
  assert.ok(!allow.some(rule => rule.includes('.claude-old')), 'a config dir without somu-kit gets no rules');
  assert.equal(JSON.parse(read(cwd, '.drupal-contrib/install.json')).plugins, true);
  run();
  assert.ok(!fs.existsSync(path.join(cwd, '.claude/skills/drupal-gitlab')), 'plugin mode is remembered');
  run('--no-plugins');
  assert.ok(fs.existsSync(path.join(cwd, '.claude/skills/drupal-gitlab/SKILL.md')));
  assert.ok(fs.existsSync(path.join(cwd, '.claude/agents/drupal-issue-agent.md')));
  assert.equal(JSON.parse(read(cwd, '.drupal-contrib/install.json')).plugins, undefined);
});

test('re-running setup never prunes installer-recorded external skills', t => {
  const cwd = workspace(t);
  fs.mkdirSync(path.join(cwd, 'web'));
  setup(cwd, '--target', 'claude-code');
  // Simulate an earlier online run that pulled `how` through output.copy().
  put(cwd, '.claude/skills/how/SKILL.md', 'external');
  const lockPath = path.join(cwd, '.drupal-contrib/install.json');
  const lock = JSON.parse(read(cwd, '.drupal-contrib/install.json'));
  lock.files['.claude/skills/how/SKILL.md'] = 'recorded';
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2));
  const output = setup(cwd);
  assert.equal(read(cwd, '.claude/skills/how/SKILL.md'), 'external');
  assert.doesNotMatch(output, /skills\/how\/SKILL\.md \(removed/);
  assert.ok('.claude/skills/how/SKILL.md' in JSON.parse(read(cwd, '.drupal-contrib/install.json')).files);
});

test('updates owned files but preserves user edits, custom skills, and linked parents', t => {
  const cwd = workspace(t);
  const first = writer(cwd);
  first.write('owned.md', 'v1');
  const second = writer(cwd, first.files);
  second.write('owned.md', 'v2');
  assert.equal(read(cwd, 'owned.md'), 'v2');
  put(cwd, 'owned.md', 'user edits');
  const third = writer(cwd, second.files);
  third.write('owned.md', 'v3');
  assert.equal(read(cwd, 'owned.md'), 'user edits');
  assert.equal(read(cwd, '.drupal-contrib/proposals/owned.md'), 'v3');
  put(cwd, '.drupal-contrib/proposals/owned.md', 'edited proposal');
  third.write('owned.md', 'v4');
  assert.equal(read(cwd, '.drupal-contrib/proposals/owned.md'), 'edited proposal');
  assert.ok(fs.readdirSync(path.join(cwd, '.drupal-contrib/proposals')).some(name => name.startsWith('owned.md.proposed-')));
  const outside = workspace(t);
  fs.symlinkSync(outside, path.join(cwd, '.codex'));
  third.write('.codex/config.toml', 'no escape');
  assert.deepEqual(fs.readdirSync(outside), []);
  put(cwd, '.claude/skills/custom/SKILL.md', 'custom');
  setup(cwd);
  assert.equal(read(cwd, '.claude/skills/custom/SKILL.md'), 'custom');
});

test('Codex agent generation preserves complete procedures and escapes TOML', t => {
  const cwd = workspace(t);
  const body = fs.readFileSync(src('agents/drupal-issue-agent.md'), 'utf8');
  put(cwd, 'agent.toml', agentToml(body));
  const parsed = spawnSync('python3', ['-c', 'import tomllib,json; print(json.dumps(tomllib.load(open("agent.toml","rb"))))'], { cwd, encoding: 'utf8' });
  assert.equal(parsed.status, 0, parsed.stderr);
  const agent = JSON.parse(parsed.stdout);
  assert.equal(agent.name, 'drupal-issue-agent');
  assert.match(agent.developer_instructions, /- run shell commands within the procedure/);
  assert.match(agent.developer_instructions, /- edit existing files where the procedure permits/);
  assert.match(agent.developer_instructions, /- delegate work to native subagents/);
  assert.match(agent.developer_instructions, /- call read_doc on the agent-module-docs MCP server when available/);
  assert.ok(agent.developer_instructions.endsWith(body.replace(/^---\n[\s\S]*?\n---\n/, '')));
  assert.equal(agent.model, undefined);
});

test('invalid CLI targets fail before writing', t => {
  const cwd = workspace(t);
  const result = spawnSync(process.execPath, [src('bin/setup.js'), '--target', 'unknown'], { cwd, encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.deepEqual(fs.readdirSync(cwd), []);
});

test('external pulls are grouped, staged, tracked, and explicit-only metadata is retained', t => {
  const cwd = workspace(t);
  const output = writer(cwd);
  const calls = [];
  const entries = [{ name: 'first', repo: 'owner/repo' }, { name: 'second', repo: 'owner/repo' }];
  installExternal({ cwd, targets: ['claude-code', 'codex'], entries, output,
    run(command, args, config) {
      assert.equal(command, 'npx');
      assert.notEqual(config.cwd, cwd);
      calls.push(args);
      const target = args[args.indexOf('--agent') + 1];
      assert.deepEqual(args.filter((_, i) => args[i - 1] === '--skill'), ['first', 'second']);
      for (const { name } of entries) put(config.cwd, `${target === 'codex' ? '.agents' : '.claude'}/skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: Test\ndisable-model-invocation: true\n---\n`);
      put(config.cwd, 'skills-lock.json', JSON.stringify({ version: 1, skills: { first: { source: 'owner/repo', sourceType: 'github', computedHash: 'first' }, second: { source: 'owner/repo', sourceType: 'github', computedHash: 'second' } } }));
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(Object.keys(JSON.parse(read(cwd, 'skills-lock.json')).skills).length, 2);
  assert.match(read(cwd, '.agents/skills/first/agents/openai.yaml'), /allow_implicit_invocation: false/);
  assert.ok(fs.existsSync(path.join(cwd, '.claude/skills/second/SKILL.md')));
  installExternal({ cwd, targets: ['codex'], entries, output, run() { assert.fail('Existing skills must not be downloaded again'); } });
});

test('offline external pulls are non-fatal and custom skill metadata survives', t => {
  const cwd = workspace(t);
  put(cwd, '.agents/skills/custom/SKILL.md', '---\nname: custom\ndisable-model-invocation: true\n---\n');
  const metadata = 'interface:\n  display_name: "Mine"\npolicy:\n  allow_implicit_invocation: false\n';
  put(cwd, '.agents/skills/custom/agents/openai.yaml', metadata);
  const output = writer(cwd);
  installExternal({ cwd, targets: ['codex'], entries: [{ name: 'missing', repo: 'owner/repo', usedBy: 'Required for testing.' }, { name: 'custom', repo: 'owner/repo' }], output, run() { throw new Error('offline'); } });
  assert.equal(read(cwd, '.agents/skills/custom/agents/openai.yaml'), metadata);
  assert.equal(fs.existsSync(path.join(cwd, '.agents/skills/missing')), false);
});

// --fresh shells out to `claude`: give it a fake one and a throwaway HOME so a
// test run never touches the developer's real plugins.
function freshEnv(t, cwd, installed = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'somu-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const calls = path.join(home, 'calls.log');
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho "\${CLAUDE_CONFIG_DIR:-default} $*" >> ${JSON.stringify(calls)}\n`, { mode: 0o755 });
  for (const [dir, plugins] of Object.entries(installed)) {
    put(home, `${dir}/plugins/marketplaces/somu-kit/.keep`, '');
    put(home, `${dir}/plugins/installed_plugins.json`, JSON.stringify({ version: 2, plugins }));
  }
  const env = { ...process.env, HOME: home, PATH: `${bin}${path.delimiter}${process.env.PATH}`, DRUPAL_CONTRIB_LOCAL: path.join(cwd, '.no-local.json') };
  delete env.CLAUDE_CONFIG_DIR;
  const run = (...args) => {
    const result = spawnSync(process.execPath, [src('bin/setup.js'), '--yes', '--skip-external', ...args], { cwd, encoding: 'utf8', timeout: 15000, env });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    return result.stdout;
  };
  return { home, env, run, calls: () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n') : []) };
}

test('--fresh replaces hand-edited config, keeps localOverrides and clears old proposals', t => {
  const cwd = workspace(t);
  fs.mkdirSync(path.join(cwd, 'web'));
  const { run } = freshEnv(t, cwd);
  run();
  const shipped = { settings: read(cwd, '.claude/settings.json'), context: read(cwd, '.drupal-contrib/context.md') };
  put(cwd, '.claude/settings.json', '{"hand": "edited"}\n');
  put(cwd, '.drupal-contrib/context.md', 'my own context\n');
  run();
  assert.equal(read(cwd, '.claude/settings.json'), '{"hand": "edited"}\n', 'without --fresh an edit is kept');
  assert.ok(fs.existsSync(path.join(cwd, '.drupal-contrib/proposals/.claude/settings.json')));
  const state = JSON.parse(read(cwd, '.drupal-contrib/install.json'));
  state.localOverrides = ['.drupal-contrib/context.md'];
  put(cwd, '.drupal-contrib/install.json', JSON.stringify(state));
  const out = run('--fresh');
  assert.equal(read(cwd, '.claude/settings.json'), shipped.settings);
  assert.match(out, /settings\.json \(replaced a local edit: --fresh\)/);
  assert.equal(read(cwd, '.drupal-contrib/context.md'), 'my own context\n', 'an override survives --fresh');
  assert.match(out, /context\.md \(local override kept; proposal/);
  assert.ok(!fs.existsSync(path.join(cwd, '.drupal-contrib/proposals/.claude/settings.json')), 'old proposals are cleared');
  assert.equal(read(cwd, '.drupal-contrib/proposals/.drupal-contrib/context.md'), shipped.context);
});

test('--fresh updates somu-kit plugins in every account folder, for user scope and this workspace', t => {
  const cwd = workspace(t);
  fs.mkdirSync(path.join(cwd, 'web'));
  const { run, calls, home } = freshEnv(t, cwd, {
    '.claude': {
      'core@somu-kit': [{ scope: 'user' }, { scope: 'local', projectPath: cwd }, { scope: 'local', projectPath: '/elsewhere' }],
      'other@market': [{ scope: 'user' }],
    },
    '.claude-ds': { 'drupal@somu-kit': [{ scope: 'user' }] },
  });
  const out = run('--fresh');
  assert.deepEqual(calls().map(line => line.replace(fs.realpathSync(home), '~').replace(home, '~')), [
    'default plugin marketplace update somu-kit',
    'default plugin update core@somu-kit --scope user',
    'default plugin update core@somu-kit --scope local',
    '~/.claude-ds plugin marketplace update somu-kit',
    '~/.claude-ds plugin update drupal@somu-kit --scope user',
  ]);
  assert.match(out, /somu-kit plugins updated/);
});

test('local.json "fresh": true makes every run fresh; no flag and no local.json leaves plugins alone', t => {
  const cwd = workspace(t);
  fs.mkdirSync(path.join(cwd, 'web'));
  const { env, calls } = freshEnv(t, cwd, { '.claude': { 'core@somu-kit': [{ scope: 'user' }] } });
  const go = local => {
    const result = spawnSync(process.execPath, [src('bin/setup.js'), '--yes', '--skip-external'], { cwd, encoding: 'utf8', timeout: 15000, env: { ...env, DRUPAL_CONTRIB_LOCAL: local } });
    assert.equal(result.status, 0, result.stderr + result.stdout);
  };
  go(path.join(cwd, '.no-local.json'));
  assert.deepEqual(calls(), []);
  const local = path.join(cwd, 'local.json');
  fs.writeFileSync(local, JSON.stringify({ fresh: true }));
  go(local);
  assert.equal(calls().length, 2);
  fs.writeFileSync(local, JSON.stringify({ fresh: 'yes' }));
  const bad = spawnSync(process.execPath, [src('bin/setup.js'), '--yes', '--skip-external'], { cwd, encoding: 'utf8', timeout: 15000, env: { ...env, DRUPAL_CONTRIB_LOCAL: local } });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /fresh must be true or false/);
});
