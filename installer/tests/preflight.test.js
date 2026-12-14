'use strict';

// preflight.py stamps the commit it checked; check-command.py refuses a push
// to a Drupal issue fork unless the pushed commit carries that stamp. Both
// run for real against a throwaway repo.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { src } = require('./layout');
const preflight = src('skills/drupal-gitlab/preflight.py');
const guard = src('templates/hooks/check-command.py');
const skip = spawnSync('python3', ['--version'], { encoding: 'utf8' }).status === 0 ? false : 'python3 not available';

function git(cwd, ...args) {
  const result = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

// <workspace>/mod: base commit on origin/1.x, one fix commit on `fix`.
function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const mod = path.join(root, 'mod');
  fs.mkdirSync(mod);
  git(mod, 'init', '-q', '-b', '1.x');
  fs.writeFileSync(path.join(mod, 'a.php'), '<?php\n');
  git(mod, 'add', '.');
  git(mod, 'commit', '-qm', 'Init');
  git(mod, 'update-ref', 'refs/remotes/origin/1.x', 'HEAD');
  git(mod, 'remote', 'add', 'ai-123', 'git@git.drupal.org:issue/ai-123.git');
  git(mod, 'remote', 'add', 'gh', 'git@github.com:someone/ai.git');
  git(mod, 'checkout', '-qb', 'fix');
  commit(mod, '$x = 1;\n', 'Fix the thing');
  return { root, mod };
}

function commit(mod, line, message) {
  fs.appendFileSync(path.join(mod, 'a.php'), line);
  git(mod, 'commit', '-qam', message);
}

const run = (mod) => spawnSync('python3', [preflight, '--repo', mod, '--base', 'origin/1.x'], { encoding: 'utf8' });
const push = (cwd, command) => spawnSync('python3', [guard], {
  input: JSON.stringify({ cwd, tool_input: { command } }), encoding: 'utf8',
}).status;

test('an issue-fork push needs a preflight stamp for the pushed commit', { skip }, (t) => {
  const { root, mod } = workspace(t);
  assert.equal(push(root, 'git -C mod push ai-123 HEAD'), 2, 'no stamp yet');
  assert.equal(push(root, 'git -C mod push gh HEAD'), 0, 'other hosts are not gated');
  assert.equal(push(root, 'git -C mod push --delete ai-123 old'), 0, 'deleting a branch pushes no commit');
  assert.equal(push(root, 'git -C mod push git@git.drupal.org:issue/ai-123.git HEAD'), 2, 'URL remotes are gated too');

  const result = run(mod);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(push(root, 'git -C mod push ai-123 HEAD'), 0);
  assert.equal(push(root, 'git -C mod push --force-with-lease ai-123 fix'), 0);
  assert.equal(push(mod, 'git push ai-123 HEAD:fix'), 0, 'cwd from the hook input');
  assert.equal(push(root, 'git -C mod push ai-123 HEAD:fix 2>&1 | tail -4'), 0, 'a redirection fd is not a refspec');
  assert.equal(push(root, 'git -C mod push ai-123 HEAD:fix 2>/dev/null'), 0, 'a redirection fd is not a refspec');
  assert.equal(push(root, 'bash -c "git -C mod push ai-123 HEAD"'), 0);

  git(mod, 'commit', '-q', '--amend', '-m', 'Fix the thing better');
  assert.equal(push(root, 'git -C mod push --force-with-lease ai-123 HEAD'), 2, 'an amend needs a new run');
  assert.equal(push(root, 'git -C mod push --force-with-lease ai-123 HEAD 2>&1'), 2, 'a redirection does not skip the check');
});

test('preflight fails on debug calls, added TODOs and AI credit, and drops the stamp', { skip }, (t) => {
  const { root, mod } = workspace(t);
  assert.equal(run(mod).status, 0);
  commit(mod, 'dpm($x); // TODO remove\n', 'Debug');
  const result = run(mod);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /debug call added/);
  assert.match(result.stdout, /TODO\/FIXME added/);
  assert.equal(push(root, 'git -C mod push ai-123 HEAD'), 2);

  git(mod, 'reset', '-q', '--soft', 'HEAD~1');
  git(mod, 'checkout', '-q', 'HEAD', '--', 'a.php');
  commit(mod, '// @todo Remove in 3.0.0, see https://www.drupal.org/node/1.\n$this->dump();\n', 'Fix it\n\nCo-authored-by: Claude <noreply@anthropic.com>');
  const credit = run(mod);
  assert.equal(credit.status, 1);
  assert.match(credit.stdout, /commit message/);
  assert.doesNotMatch(credit.stdout, /debug call|TODO/, 'method calls and @todo pass');
});

test('preflight reports a conflict with the target branch', { skip }, (t) => {
  const { mod } = workspace(t);
  git(mod, 'checkout', '-q', '1.x');
  commit(mod, '$x = 2;\n', 'Upstream change');
  git(mod, 'update-ref', 'refs/remotes/origin/1.x', 'HEAD');
  git(mod, 'checkout', '-q', 'fix');
  const result = run(mod);
  if (/merge-tree needs Git/.test(result.stderr)) return t.skip('git older than 2.38');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /conflicts with origin\/1\.x in: a\.php/);
});
