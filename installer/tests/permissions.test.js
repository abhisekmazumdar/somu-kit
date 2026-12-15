'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { src, skillNames, listFiles } = require('./layout');
const raw = fs.readFileSync(src('templates/settings.json.template'), 'utf8');
const { permissions } = JSON.parse(raw.replace(/\{\{[A-Z_]+\}\}/g, 'placeholder'));

// Approximates Claude Code's Bash rule matching: `*` stands for any text, and
// a trailing ` *` also matches the bare command.
const matches = (rule, command) => {
  const body = rule.match(/^Bash\((.*)\)$/)?.[1];
  if (!body) return false;
  const pattern = body.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${pattern}$`).test(command) || (body.endsWith(' *') && body.slice(0, -2) === command);
};
const asks = (command) => permissions.ask.some((rule) => matches(rule, command));

test('no allow rule starts with a wildcard', () => {
  // Claude Code warns at startup about these, and they auto-approve any command containing the text.
  for (const rule of permissions.allow) assert.doesNotMatch(rule, /^\w+\(\*/, rule);
});

test('GitLab writes are asked, never denied', () => {
  for (const rule of permissions.deny) assert.doesNotMatch(rule, /glab/, rule);
});

const outward = [
  'GITLAB_HOST=git.drupalcode.org glab mr note 12 -m "hi" --repo project/ai',
  'glab --repo project/ai mr comment 12 -m hi',
  'glab mr merge 12', 'glab mr approve 12', 'glab mr close 12',
  'GITLAB_HOST=git.drupalcode.org glab issue note 3 -m hi', 'glab issue comment 3 -m hi',
  'glab issue create -t x', 'glab issue update 3', 'glab issue close 3',
  'glab ci run', 'glab pipeline run',
  'glab api --hostname git.drupalcode.org -f title=x /projects/1/merge_requests',
  'GITLAB_HOST=git.drupalcode.org glab api -X POST projects/1/issues/3/notes -F body=@draft.md',
  'glab api --method PUT projects/1/merge_requests/2', 'glab api projects/1/notes --raw-field body=x',
  'glab api graphql --input query.json', 'glab api -XDELETE projects/1/issues/3/notes/4',
  'drupalorg issue:assign 3540491', 'drupalorg issue:label 3540491 x', 'drupalorg issue:fork 3540491',
  'drupalorg issue:get-access 3540491', 'drupalorg self:update',
  'git merge main', 'git -C module revert HEAD',
  // Ready and the MR text are the human's: the agent opens drafts with create_mr.py.
  'GITLAB_HOST=git.drupalcode.org glab mr create --repo issue/ai-1',
  'GITLAB_HOST=git.drupalcode.org glab mr update 12 --ready -R project/ai',
  'glab mr update 12 --description x',
  'git stash drop', 'git -C module stash clear', 'git checkout -- src/File.php', 'git checkout main -- src',
];
for (const command of outward) test(`asks before ${command}`, () => assert.ok(asks(command)));

const reads = [
  'GITLAB_HOST=git.drupalcode.org glab mr list --repo project/ai --search 3540491',
  'GITLAB_HOST=git.drupalcode.org glab issue view 3 --repo project/ai',
  'GITLAB_HOST=git.drupalcode.org glab ci status -b main -R project/ai',
  'GITLAB_HOST=git.drupalcode.org glab api --hostname git.drupalcode.org projects/project%2Fai/merge_requests/61',
  'GITLAB_HOST=git.drupalcode.org glab api "projects/project%2Fai/pipelines/9/jobs?per_page=100"',
  'drupalorg issue:show 3540491', 'drupalorg mr:list 3540491',
  'git status', 'git checkout feature', 'git stash list',
  'python3 .claude/skills/drupal-gitlab/watch_pipeline.py --project project/ai --mr 12 --since 2026-12-01T10:00:00Z',
  'python3 .claude/skills/drupal-gitlab/watch_pipeline.py --project project/ai --mr 12 --since 2026-12-01T10:00:00Z --hc',
  'python3 .claude/skills/drupal-gitlab/hc_job.py --name ai-unit -- ddev exec phpunit tests/src/Unit',
  'date -u +%Y-%m-%dT%H:%M:%SZ',
];
// Code goes out without a prompt; only posts in the user's name and direction changes ask.
const contributes = [
  'git commit -m fix', 'git -C module commit -m fix',
  'git push fork HEAD', 'git -C module push --force-with-lease fork HEAD',
  'git pull', 'git -C module rebase origin/1.x',
  'python3 .claude/skills/drupal-gitlab/create_mr.py --fork issue/ai-1 --target project/ai',
  'python3 .claude/skills/drupal-gitlab/check_text.py --commits origin/1.x..HEAD --repo module',
  'python3 .claude/skills/drupal-gitlab/preflight.py --repo module --base origin/1.x',
];
for (const command of [...reads, ...contributes]) test(`does not ask before ${command}`, () => {
  assert.ok(!asks(command));
  assert.ok(permissions.allow.some((rule) => matches(rule, command)));
});

// The OS sandbox limits what approved shell commands (and the dependency code
// they run) can read and reach. It adds isolation only: the allow/ask tiers
// above still decide what runs, so a sandboxed command never skips an ask.
test('sandbox isolates shell commands without changing the permission tiers', () => {
  const { sandbox } = JSON.parse(raw.replace(/\{\{[A-Z_]+\}\}/g, 'placeholder'));
  assert.equal(sandbox.enabled, true);
  assert.equal(sandbox.autoAllowBashIfSandboxed, false, 'sandboxing must not auto-approve ask-tier commands');
  assert.equal(sandbox.enableWeakerNetworkIsolation, true, 'glab (Go) needs the macOS trust service for TLS');
  for (const dir of ['~/.ssh', '~/.aws']) assert.ok(sandbox.filesystem.denyRead.includes(dir), dir);
  // ssh remotes need ~/.ssh, and DDEV needs Docker: both run outside.
  const excluded = (command) => sandbox.excludedCommands.some((rule) => matches(`Bash(${rule})`, command));
  for (const command of ['ddev exec phpunit', 'git push fork HEAD', 'git -C module push --force-with-lease fork HEAD', 'git fetch origin', 'git clone --branch 1.x git@git.drupal.org:project/ai.git x']) {
    assert.ok(excluded(command), command);
  }
  for (const command of ['git commit -m fix', 'git -C module rebase origin/1.x', 'vendor/bin/phpcs src', 'composer install']) {
    assert.ok(!excluded(command), `${command} stays sandboxed`);
  }
  // hc runs programs outside the sandbox, so sandboxed commands never get its
  // socket. Only these two scripts reach it, each checking its own arguments:
  // hc_job.py runs nothing but `ddev exec ... phpunit`, which runs outside anyway.
  for (const command of [
    'python3 .claude/skills/drupal-gitlab/hc_job.py --name ai-unit -- ddev exec phpunit tests/src/Unit',
    'python3 .claude/skills/drupal-gitlab/watch_pipeline.py --project project/ai --mr 12 --hc',
  ]) assert.ok(excluded(command), command);
  for (const command of [
    'python3 .claude/skills/drupal-gitlab/watch_pipeline.py --project project/ai --mr 12',
    'hc run --bg -- sh', 'hc ls',
  ]) assert.ok(!excluded(command), `${command} stays sandboxed`);
  for (const host of ['www.drupal.org', 'git.drupalcode.org', 'packagist.org']) assert.ok(sandbox.network.allowedDomains.includes(host), host);
});

// Claude Code ignores autoMode in project settings, so it ships as a snippet
// the user merges into their own settings. Every list keeps the built-ins.
test('auto-mode snippet keeps the built-in rules and gates project/ and security/', () => {
  const { autoMode } = JSON.parse(fs.readFileSync(src('templates/auto-mode.json'), 'utf8'));
  for (const list of ['environment', 'allow', 'soft_deny']) assert.equal(autoMode[list][0], '$defaults', list);
  assert.match(autoMode.allow.join('\n'), /issue\/<project>-<nid>/);
  assert.match(autoMode.soft_deny.join('\n'), /project\/\*[\s\S]*security\/\*/);
  assert.ok(!('autoMode' in JSON.parse(raw.replace(/\{\{[A-Z_]+\}\}/g, 'placeholder'))), 'project settings would be ignored');
});
