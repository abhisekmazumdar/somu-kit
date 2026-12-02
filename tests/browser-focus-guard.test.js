'use strict';

// core/hooks/browser-focus-guard.py: browser calls that would take the
// user's window focus are denied or asked; everything else passes.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const hook = path.join(root, 'core', 'hooks', 'browser-focus-guard.py');

function run(tool_name, tool_input, env = { DISPLAY: ':0' }) {
  const result = spawnSync('python3', [hook], {
    input: JSON.stringify({ tool_name, tool_input }),
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput.permissionDecision : 'pass';
}

const bash = {
  deny: [
    'playwright-cli -s=agent tab-new https://example.com',
    'playwright-cli -s agent tab-select 2',
    'playwright-cli tab-select 0',
    'playwright-cli -s=agent attach --cdp=http://127.0.0.1:9223 >/dev/null && playwright-cli -s=agent tab-new https://x.test',
    'P() { playwright-cli -s=chk "$@"; }; playwright-cli -s=chk tab-new about:blank',
    'npx @playwright/cli@latest -s=x tab-new https://x.test',
    'bash -lc "playwright-cli -s=agent tab-select 1"',
    'FOO=1 playwright-cli --session=agent tab-new',
    // A deny wins over an ask in the same command.
    'playwright-cli -s=real tab-new https://x.test; playwright-cli -s=agent tab-select 1',
  ],
  ask: [
    'playwright-cli -s=real tab-new https://git.example.org',
    'playwright-cli -s=real tab-select 8',
    'playwright-cli -s=real attach --cdp=ws://127.0.0.1:9222/devtools/browser',
    'playwright-cli attach --cdp=chrome',
    'playwright-cli -s=me attach --extension',
    'playwright-cli -s=wp open --headed https://example.com',
    'agent-chrome login https://git.example.org',
    'agent-chrome stop && agent-chrome start --headed',
    'bash core/skills/browser-access/agent-chrome.sh login',
  ],
  pass: [
    'playwright-cli -s=agent attach --cdp=http://127.0.0.1:9223',
    'playwright-cli -s=agent goto https://example.com',
    'playwright-cli -s=agent tab-list',
    'playwright-cli -s=agent tab-close 1',
    'playwright-cli -s=wp open https://example.com',
    'playwright-cli show',
    'agent-chrome start',
    'agent-chrome status',
    'agent-chrome stop',
    'echo "run agent-chrome login"',
    'echo "playwright-cli tab-new"',
    'grep tab-select notes.md',
    'git status',
  ],
};
for (const [want, commands] of Object.entries(bash)) {
  for (const command of commands) {
    test(`${want}: ${command}`, () => assert.equal(run('Bash', { command }), want));
  }
}

const mcp = [
  ['deny', 'mcp__plugin_playwright_playwright__browser_navigate', { url: 'https://x.test' }],
  ['deny', 'mcp__playwright__browser_tabs', { action: 'new' }],
  ['deny', 'mcp__chrome-devtools__new_page', { url: 'https://x.test' }],
  ['deny', 'mcp__chrome-devtools__new_page', { url: 'https://x.test', background: false }],
  ['deny', 'mcp__chrome-devtools__select_page', { pageId: 2, bringToFront: true }],
  ['pass', 'mcp__chrome-devtools__new_page', { url: 'https://x.test', background: true }],
  ['pass', 'mcp__chrome-devtools__select_page', { pageId: 2 }],
  ['pass', 'mcp__chrome-devtools__take_screenshot', {}],
  ['pass', 'mcp__safari-mcp__create_tab', { url: 'https://x.test' }],
];
for (const [want, tool, input] of mcp) {
  test(`${want}: ${tool} ${JSON.stringify(input)}`, () => assert.equal(run(tool, input), want));
}

test('malformed input passes', () => {
  const result = spawnSync('python3', [hook], { input: 'not json', encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
});

test('Linux without a display passes everything', { skip: process.platform !== 'linux' }, () => {
  assert.equal(run('Bash', { command: 'playwright-cli tab-new' }, {}), 'pass');
});

test('hooks.json runs the guard on Bash and browser MCP tools', () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'core', 'hooks', 'hooks.json'), 'utf8'));
  const [entry] = config.hooks.PreToolUse;
  const matcher = new RegExp(`^(?:${entry.matcher})$`);
  for (const tool of ['Bash', 'mcp__chrome-devtools__new_page', 'mcp__plugin_playwright_playwright__browser_navigate', 'mcp__playwright__browser_tabs']) {
    assert.match(tool, matcher);
  }
  assert.doesNotMatch('mcp__safari-mcp__create_tab', matcher);
  assert.match(entry.hooks[0].command, /\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/browser-focus-guard\.py/);
});
