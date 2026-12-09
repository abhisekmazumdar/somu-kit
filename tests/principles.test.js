'use strict';

// core/hooks/principles.py: the working principles reach every session and
// subagent as context, from the skills' own text, and nothing else does.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const core = path.join(root, 'core');
const hook = path.join(core, 'hooks', 'principles.py');

function run(input, pluginRoot = core) {
  const result = spawnSync('python3', ['-I', hook], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8',
    env: { PATH: process.env.PATH, CLAUDE_PLUGIN_ROOT: pluginRoot },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim() ? JSON.parse(result.stdout).hookSpecificOutput : null;
}

const listed = [...fs.readFileSync(hook, 'utf8').match(/^PRINCIPLES = \(([^)]*)\)/m)[1].matchAll(/'([a-z-]+)'/g)].map(m => m[1]);
const description = name => fs.readFileSync(path.join(core, 'skills', name, 'SKILL.md'), 'utf8').match(/^description:\s*"?(.*)$/m)[1];

test('PRINCIPLES is exactly the core skills whose description starts with "Apply"', () => {
  const apply = fs.readdirSync(path.join(core, 'skills')).filter(n => /^Apply\b/.test(description(n))).sort();
  assert.deepEqual([...listed].sort(), apply);
});

for (const event of ['SessionStart', 'SubagentStart']) {
  test(`${event} gets every principle's text as context`, () => {
    const out = run({ hook_event_name: event });
    assert.equal(out.hookEventName, event);
    for (const name of listed) {
      const title = fs.readFileSync(path.join(core, 'skills', name, 'SKILL.md'), 'utf8').match(/^# (.+)$/m)[1];
      assert.ok(out.additionalContext.includes(`## ${title}`), `${name}: heading ${title}`);
    }
    assert.doesNotMatch(out.additionalContext, /^description:|^name:/m, 'frontmatter must not leak');
  });
}

test('read-only subagents start without the principles; working ones get them', () => {
  for (const agent of ['Explore', 'Plan', 'web-fetch']) assert.equal(run({ hook_event_name: 'SubagentStart', agent_type: agent }), null, agent);
  for (const agent of ['general-purpose', 'drupal-contrib:drupal-issue-agent', 'drupal-contrib:drupal-e2e-tester']) {
    assert.equal(run({ hook_event_name: 'SubagentStart', agent_type: agent })?.hookEventName, 'SubagentStart', agent);
  }
});

test('other events and bad input get no answer, never an error', () => {
  assert.equal(run({ hook_event_name: 'PreToolUse' }), null);
  assert.equal(run({ hook_event_name: 'UserPromptSubmit' }), null);
  assert.equal(run('not json')?.hookEventName, 'SessionStart');
});

test('a missing skill is skipped, and no skills means no output', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'principles-'));
  fs.mkdirSync(path.join(dir, 'skills', 'reuse-first'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'skills', 'reuse-first', 'SKILL.md'), '---\nname: reuse-first\n---\n\n# Reuse First\n\nLook first.\n');
  const out = run({ hook_event_name: 'SessionStart' }, dir);
  assert.match(out.additionalContext, /## Reuse First\n\nLook first\./);
  assert.doesNotMatch(out.additionalContext, /Fix Root Causes/);
  assert.equal(run({ hook_event_name: 'SessionStart' }, fs.mkdtempSync(path.join(os.tmpdir(), 'principles-empty-'))), null);
});

test('hooks.json wires the script to both events', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(core, 'hooks', 'hooks.json'), 'utf8')).hooks;
  for (const event of ['SessionStart', 'SubagentStart']) {
    assert.match(hooks[event][0].hooks[0].command, /hooks\/principles\.py/, event);
  }
});
