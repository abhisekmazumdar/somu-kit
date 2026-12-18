'use strict';

// Keeps the toolkit inside Drupal.org's AI policy, core's AGENTS.md and the
// credit-abuse rules. The deterministic guards run for real (check_text.py,
// create_mr.py against a fake `glab`); the rest checks that each rule is
// still stated where the flow reads it.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { src, listFiles } = require('./layout');
const read = (file) => fs.readFileSync(src(file), 'utf8');
const skip = spawnSync('python3', ['--version'], { encoding: 'utf8' }).status === 0 ? false : 'python3 not available';

const checkText = src('skills/drupal-gitlab/check_text.py');
const createMr = src('skills/drupal-gitlab/create_mr.py');

function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function git(cwd, ...args) {
  const result = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function repoWithCommit(t, message) {
  const dir = tmp(t, 'check-text-');
  git(dir, 'init', '-q');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'base');
  git(dir, 'commit', '-q', '--allow-empty', '-m', message);
  return dir;
}

const checkCommit = (t, message) => {
  const dir = repoWithCommit(t, message);
  return spawnSync('python3', [checkText, '--commits', 'HEAD~1..HEAD', '--repo', dir], { encoding: 'utf8' });
};

test('check_text.py fails an AI credit trailer', { skip }, (t) => {
  for (const trailer of [
    'Co-Authored-By: Claude Opus <noreply@anthropic.com>',
    'Co-authored-by: Codex <codex@openai.com>',
    'Assisted-by: GitHub Copilot',
    'Generated with Claude Code',
  ]) {
    const result = checkCommit(t, `fix: #1 Thing\n\n${trailer}`);
    assert.equal(result.status, 1, trailer);
    assert.match(result.stdout, /AI credit/);
  }
});

test('check_text.py passes human trailers and accented names', { skip }, (t) => {
  const result = checkCommit(t, 'fix: #1 Validate input\n\nBy: gábor-hojtsy\nCo-authored-by: Kai Smith <kai@example.com>');
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('check_text.py fails typography drupal.org mangles', { skip }, (t) => {
  const result = checkCommit(t, 'fix: #1 Thing — with a dash');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /em dash/);
  const draft = path.join(tmp(t, 'draft-'), 'comment.md');
  fs.writeFileSync(draft, 'It’s fine…\n');
  const file = spawnSync('python3', [checkText, draft], { encoding: 'utf8' });
  assert.equal(file.status, 1);
  assert.match(file.stdout, /curly single quote/);
  assert.match(file.stdout, /ellipsis/);
});

// Answers `glab api --hostname H --method M <endpoint> ...` and logs every call.
const fakeGlab = `#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
method, endpoint = args[4], args[5]
with open(os.environ["FAKE_GLAB_LOG"], "a") as log:
    log.write(json.dumps(args) + "\\n")
if method == "POST":
    print(json.dumps({"web_url": "https://git.drupalcode.org/project/ai/-/merge_requests/9"}))
elif "merge_requests" in endpoint:
    print("[]")
else:
    print(json.dumps({"id": 2 if endpoint.endswith("project%2Fai") else 1}))
`;

const disclosure = '\n\n<details><summary>AI disclosure</summary>\n\n_Used AI to help with code._\n\n</details>\n';

function runCreateMr(t, { target = 'project/ai', title = 'fix: #1 Thing', body = `Closes #1${disclosure}` } = {}) {
  const dir = tmp(t, 'create-mr-');
  fs.writeFileSync(path.join(dir, 'glab'), fakeGlab, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'body.md'), body);
  const log = path.join(dir, 'calls.jsonl');
  const result = spawnSync('python3', [createMr, '--fork', 'issue/ai-1', '--target', target,
    '--source-branch', '1-thing', '--target-branch', '1.x', '--title', title,
    '--description-file', path.join(dir, 'body.md')], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, FAKE_GLAB_LOG: log },
  });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
  return { result, calls };
}

test('create_mr.py always opens a draft', { skip }, (t) => {
  const { result, calls } = runCreateMr(t);
  assert.equal(result.status, 0, result.stderr);
  const post = calls.find((args) => args[4] === 'POST');
  assert.ok(post.includes('title=Draft: fix: #1 Thing'), JSON.stringify(post));
  assert.match(result.stdout, /draft MR/);
});

test('create_mr.py refuses Drupal core, typography, and a missing disclosure', { skip }, (t) => {
  for (const [options, reason] of [
    [{ target: 'project/drupal' }, /core/],
    [{ title: 'fix: #1 Thing — done' }, /ASCII/],
    [{ body: 'Closes #1' }, /AI disclosure/],
  ]) {
    const { result, calls } = runCreateMr(t, options);
    assert.equal(result.status, 1, JSON.stringify(options));
    assert.match(result.stderr, reason);
    assert.ok(!calls.some((args) => args[4] === 'POST'), 'nothing was posted');
  }
});

// The rules the flow reads, where it reads them.
const rules = [
  ['agents/drupal-issue-agent.md', /Another contributor's MR is theirs/, 'no AI code in another contributor\'s MR without consent'],
  ['agents/drupal-issue-agent.md', /`mr_consent` is `none`[\s\S]*skip A10/, 'no consent means no fix loop'],
  ['agents/drupal-issue-agent.md', /Never mark an MR ready yourself/, 'MRs stay Draft'],
  ['agents/drupal-issue-agent.md', /REROLL_NEEDED/, 'reroll only when needed'],
  ['agents/drupal-issue-agent.md', /## Drupal core[\s\S]*Stop before the commit/, 'core stops before the commit'],
  ['agents/drupal-issue-agent.md', /Not checked/, 'drafts list what did not run'],
  ['agents/drupal-issue-agent.md', /check_text\.py --commits/, 'commit messages are checked before push'],
  ['agents/drupal-issue-agent.md', /preflight\.py --repo/, 'preflight stamps the commit the push guard checks'],
  ['skills/drupal-issue-reroll/SKILL.md', /preflight\.py --repo/, 'a rerolled commit is preflighted before its push'],
  ['skills/drupal-issue-start/SKILL.md', /\*\*Done when:\*\*[\s\S]*`done_when`/, 'the go list names a pass/fail behavior check and hands it on'],
  ['agents/drupal-issue-agent.md', /- Done when: <the check>/, 'the final report says whether done_when passed'],
  ['agents/drupal-e2e-tester.md', /Done when[\s\S]*verdict is FAIL/, 'the tester checks done_when first and it decides the verdict'],
  ['agents/drupal-issue-agent.md', /Don't pull people in/, 'no unprompted mentions'],
  ['skills/drupal-issue-start/SKILL.md', /issues_enabled/, 'migration detected from GitLab, not guessed'],
  ['skills/drupal-issue-start/SKILL.md', /mr_consent/, 'the go checklist shows MR ownership'],
  ['skills/drupal-issue-start/SKILL.md', /field_issue_assigned/, 'the assignee is looked up where drupalorg leaves it out'],
  ['skills/drupal-issue-start/SKILL.md', /❌ <name>: review and draft only, no code/, 'an issue assigned to someone else blocks code'],
  ['skills/drupal-issue-start/SKILL.md', /merge_requests\?state=all/, 'closed MRs are read as earlier attempts'],
  ['skills/drupal-issue-start/SKILL.md', /Full rewrite agreed with the maintainers/, 'a full rewrite needs maintainer agreement'],
  ['agents/drupal-issue-agent.md', /Status guard[\s\S]*\*\*Closed\*\*[\s\S]*`assignee` is `other`[\s\S]*maintainer's decision[\s\S]*full rewrite/, 'the status guard covers every no-code case'],
  ['agents/drupal-issue-agent.md', /for each hunk of the diff, name the part of the issue/, 'every hunk maps to the issue'],
  ['agents/drupal-issue-agent.md', /extends an existing test class or data provider/, 'extend existing tests first'],
  ['agents/drupal-issue-agent.md', /run the test-only job/, 'core runs end with the test-only reminder'],
  ['skills/drupal-issue-reroll/SKILL.md', /merge-tree/, 'reroll checks for a conflict first'],
  ['skills/drupal-issue-start/references/security-issues.md', /Take `assignee` from[\s\S]*skip SKILL\.md's assignee/, 'a security issue gets its assignee without a public lookup'],
  ['skills/drupal-issue-start/references/security-issues.md', /Security Team member list/, 'Security Team claims are verified'],
  ['skills/drupal-issue-start/references/security-issues.md', /never "Fix XSS\s+in formatter"/, 'security commit messages do not disclose'],
  ['skills/drupalorg-writing/SKILL.md', /Plain ASCII punctuation in general/, 'plain ASCII in drafts'],
  ['skills/drupalorg-writing/SKILL.md', /Never claim a check that didn't run/, 'no claimed testing'],
  ['skills/drupal-gitlab/references/commit-messages.md', /contribution record/, 'credit comes from the contribution record'],
  ['skills/drupal-gitlab/SKILL.md', /Draft until the human says otherwise/, 'MR conventions say Draft'],
];
for (const [file, pattern, why] of rules) test(`${file}: ${why}`, () => assert.match(read(file), pattern));

test('the agent asks for no confidence label, which drupalorg-writing bans', () => {
  assert.doesNotMatch(read('agents/drupal-issue-agent.md'), /(high|moderate|low)\s+confidence|confidence[-\s]+qualifie[rd]/i);
});

test('nothing still opens an MR as ready', () => {
  const files = ['skills', 'agents'].flatMap((dir) => listFiles(dir)).filter((file) => file.endsWith('.md'));
  for (const file of files) assert.doesNotMatch(read(file), /ready, not draft/i, file);
});

test('drupal-contrib is GPL-2.0-or-later and credits ai_best_practices', () => {
  const repo = path.resolve(__dirname, '..', '..');
  const plugin = JSON.parse(fs.readFileSync(path.join(repo, 'drupal-contrib/.claude-plugin/plugin.json'), 'utf8'));
  assert.equal(plugin.license, 'GPL-2.0-or-later');
  assert.match(fs.readFileSync(path.join(repo, 'drupal-contrib/LICENSE.txt'), 'utf8'), /GNU GENERAL PUBLIC LICENSE\s+Version 2/);
  assert.match(fs.readFileSync(path.join(repo, 'CREDITS.md'), 'utf8'), /ai_best_practices/);
});
