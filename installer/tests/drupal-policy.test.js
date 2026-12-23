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

// mr_drafts.py: a review goes to GitLab as pending drafts, never published.
const mrDrafts = src('skills/drupal-gitlab/mr_drafts.py');
const fakeDraftsGlab = `#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
method, endpoint = args[4], args[5]
body = sys.stdin.read() if "--input" in args else None
with open(os.environ["FAKE_GLAB_LOG"], "a") as log:
    log.write(json.dumps({"method": method, "endpoint": endpoint, "body": json.loads(body) if body else None}) + "\\n")
if method == "POST":
    print(json.dumps({"id": 77}))
elif endpoint.endswith("/draft_notes"):
    print(os.environ.get("FAKE_DRAFTS", "[]"))
elif endpoint.endswith("/versions"):
    print(json.dumps([{"base_commit_sha": "b", "start_commit_sha": "s", "head_commit_sha": "h"}]))
elif "/diffs" in endpoint:
    print(json.dumps([{"old_path": "src/A.php", "new_path": "src/A.php", "deleted_file": False,
        "diff": "@@ -7,3 +7,4 @@ ns\\n use A;\\n+use B;\\n use C;\\n-old();\\n+new();\\n"}]))
`;
const withSummary = JSON.stringify([{ id: 1, note: `Summary.${disclosure}` }]);

function runMrDrafts(t, args, { drafts = '[]', input } = {}) {
  const dir = tmp(t, 'mr-drafts-');
  fs.writeFileSync(path.join(dir, 'glab'), fakeDraftsGlab, { mode: 0o755 });
  const log = path.join(dir, 'calls.jsonl');
  const result = spawnSync('python3', [mrDrafts, ...args], {
    encoding: 'utf8', input,
    env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, FAKE_GLAB_LOG: log, FAKE_DRAFTS: drafts },
  });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
  return { result, calls, posts: calls.filter((call) => call.method === 'POST') };
}

test('mr_drafts.py posts the summary as a pending draft', { skip }, (t) => {
  const { result, posts } = runMrDrafts(t, ['--project', 'project/ai', 'note', '12', '-'], { input: `1. Rename x.${disclosure}` });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(posts.length, 1);
  assert.match(posts[0].endpoint, /merge_requests\/12\/draft_notes$/);
  assert.match(result.stdout, /Pending until you submit/);
});

test('mr_drafts.py anchors inline drafts in the diff, with old_line on unchanged lines', { skip }, (t) => {
  const added = runMrDrafts(t, ['--project', 'project/ai', 'inline', '12', 'src/A.php', '8', 'Why B?'], { drafts: withSummary });
  assert.equal(added.result.status, 0, added.result.stderr);
  assert.deepEqual(added.posts[0].body.position, { position_type: 'text', base_sha: 'b', start_sha: 's', head_sha: 'h', old_path: 'src/A.php', new_path: 'src/A.php', new_line: 8 });
  const context = runMrDrafts(t, ['--project', 'project/ai', 'inline', '12', 'src/A.php', '9', 'Keep C.'], { drafts: withSummary });
  assert.equal(context.result.status, 0, context.result.stderr);
  assert.equal(context.posts[0].body.position.old_line, 8);
  assert.equal(context.posts[0].body.position.new_line, 9);
  const reply = runMrDrafts(t, ['--project', 'project/ai', 'reply', '12', 'abc123', 'Done.'], { drafts: withSummary });
  assert.equal(reply.posts[0].body.in_reply_to_discussion_id, 'abc123');
});

test('mr_drafts.py refuses core, other namespaces, mentions, typography, a missing disclosure and unanchorable lines', { skip }, (t) => {
  for (const [args, options, reason] of [
    [['--project', 'project/drupal', 'note', '1', 'x'], {}, /core/],
    [['--project', 'security/123-x', 'note', '1', 'x'], {}, /project\/<name>/],
    [['--project', 'issue/ai-1', 'note', '1', 'x'], {}, /project\/<name>/],
    [['--project', 'project/ai', 'note', '1', `Thanks @alice.${disclosure}`], {}, /@alice/],
    [['--project', 'project/ai', 'note', '1', `It’s done.${disclosure}`], {}, /curly/],
    [['--project', 'project/ai', 'note', '1', 'No disclosure.'], {}, /AI disclosure/],
    [['--project', 'project/ai', 'inline', '1', 'src/A.php', '8', 'x'], {}, /summary `note`/],
    [['--project', 'project/ai', 'inline', '1', 'src/A.php', '40', 'x'], { drafts: withSummary }, /outside every hunk[\s\S]*7, 8, 9/],
    [['--project', 'project/ai', 'inline', '1', 'src/B.php', '8', 'x'], { drafts: withSummary }, /not in MR/],
  ]) {
    const { result, posts } = runMrDrafts(t, args, options);
    assert.equal(result.status, 1, JSON.stringify(args));
    assert.match(result.stderr, reason, JSON.stringify(args));
    assert.equal(posts.length, 0, 'nothing was posted');
  }
  assert.doesNotMatch(fs.readFileSync(mrDrafts, 'utf8'), /draft_notes\/bulk_publish|\/publish/, 'it never publishes');
});

test('mr_drafts.py lets backticked code like `@group` through', { skip }, (t) => {
  const { result } = runMrDrafts(t, ['--project', 'project/ai', 'note', '1', `Add \`@group ai\`, see a@b.org.${disclosure}`]);
  assert.equal(result.status, 0, result.stderr);
});

// post_note.py: a live comment, posted only when the human asks. A reply goes
// in the thread of the comment it answers, never as a new top-level comment.
const postNote = src('skills/drupal-gitlab/post_note.py');
const fakeNotesGlab = `#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
method, endpoint = args[4], args[5]
body = sys.stdin.read() if "--input" in args else None
store = os.environ["FAKE_GLAB_LOG"] + ".body"
with open(os.environ["FAKE_GLAB_LOG"], "a") as log:
    log.write(json.dumps({"method": method, "endpoint": endpoint, "body": json.loads(body) if body else None}) + "\\n")
if method in ("POST", "PUT"):
    sent = json.loads(body)["body"]
    open(store, "w").write(os.environ.get("FAKE_POSTED", sent))
    print(json.dumps({"id": 55 if method == "PUT" else 99, "body": sent}))
elif "/discussions" in endpoint:
    print(json.dumps([{"id": "aaa", "notes": [{"id": 54}]}, {"id": "bbb", "notes": [{"id": 55}, {"id": 56}]}]))
elif "/notes/" in endpoint:
    print(json.dumps({"body": open(store).read()}))
`;
const item = 'https://git.drupalcode.org/project/ai/-/work_items/3';

function runPostNote(t, args, { input, posted } = {}) {
  const dir = tmp(t, 'post-note-');
  fs.writeFileSync(path.join(dir, 'glab'), fakeNotesGlab, { mode: 0o755 });
  const log = path.join(dir, 'calls.jsonl');
  const env = { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, FAKE_GLAB_LOG: log };
  if (posted !== undefined) env.FAKE_POSTED = posted;
  const result = spawnSync('python3', [postNote, ...args], { encoding: 'utf8', input, env });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
  return { result, calls, writes: calls.filter((call) => call.method !== 'GET') };
}

test('post_note.py reply posts in the thread of the linked comment and prints its link', { skip }, (t) => {
  const { result, writes } = runPostNote(t, ['reply', `${item}#note_56`, '-'], { input: `Fixed in the latest push.${disclosure}` });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].method, 'POST');
  assert.match(writes[0].endpoint, /issues\/3\/discussions\/bbb\/notes$/, 'the thread holding note 56, not a new comment');
  assert.match(result.stdout, /Replied in the thread: https:\/\/git\.drupalcode\.org\/project\/ai\/-\/work_items\/3#note_99/);
});

test('post_note.py new and edit post where they say, on work items and MRs', { skip }, (t) => {
  const fresh = runPostNote(t, ['new', 'https://git.drupalcode.org/project/ai/-/merge_requests/12', `Ready.${disclosure}`]);
  assert.equal(fresh.result.status, 0, fresh.result.stderr);
  assert.match(fresh.writes[0].endpoint, /merge_requests\/12\/notes$/);
  assert.match(fresh.result.stdout, /Posted: .*merge_requests\/12#note_99/);
  const edit = runPostNote(t, ['edit', `${item}#note_55`, `Reworded.${disclosure}`]);
  assert.equal(edit.result.status, 0, edit.result.stderr);
  assert.equal(edit.writes[0].method, 'PUT');
  assert.match(edit.writes[0].endpoint, /issues\/3\/notes\/55$/);
});

test('post_note.py lets through only the mentions the human named', { skip }, (t) => {
  const named = runPostNote(t, ['reply', `${item}#note_54`, `Thanks @alice.${disclosure}`, '--mention', 'alice']);
  assert.equal(named.result.status, 0, named.result.stderr);
  const other = runPostNote(t, ['reply', `${item}#note_54`, `Thanks @alice and @bob.${disclosure}`, '--mention', 'alice']);
  assert.equal(other.result.status, 1);
  assert.match(other.result.stderr, /@bob/);
  assert.doesNotMatch(other.result.stderr, /@alice/);
});

test('post_note.py refuses core, security, a reply without a comment link, missing disclosure and a mismatch', { skip }, (t) => {
  for (const [args, reason] of [
    [['reply', 'https://git.drupalcode.org/project/drupal/-/work_items/3#note_1', `x${disclosure}`], /core/],
    [['new', 'https://git.drupalcode.org/security/123-ai/-/work_items/3', `x${disclosure}`], /project\/<name>/],
    [['reply', item, `x${disclosure}`], /#note_<id>/],
    [['new', `${item}#note_54`, `x${disclosure}`], /use `reply`/],
    [['reply', `${item}#note_77`, `x${disclosure}`], /No comment #note_77/],
    [['new', item, 'No disclosure.'], /AI disclosure/],
    [['new', item, `It’s done.${disclosure}`], /curly/],
  ]) {
    const { result, writes } = runPostNote(t, args);
    assert.equal(result.status, 1, JSON.stringify(args));
    assert.match(result.stderr, reason, JSON.stringify(args));
    assert.equal(writes.length, 0, 'nothing was posted');
  }
  const changed = runPostNote(t, ['new', item, `x${disclosure}`], { posted: 'mangled' });
  assert.equal(changed.result.status, 1);
  assert.match(changed.result.stderr, /differs from the draft: .*#note_99/);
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
  ['agents/drupal-issue-agent.md', /### A11\. Leave the review on the MR as pending drafts[\s\S]*mr_drafts\.py[\s\S]*Never publish/, 'the review goes on the MR as pending drafts, never published'],
  ['skills/drupalorg-writing/SKILL.md', /A review of an MR on git\.drupalcode\.org[\s\S]*pending drafts/, 'writing knows where an MR review goes'],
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
