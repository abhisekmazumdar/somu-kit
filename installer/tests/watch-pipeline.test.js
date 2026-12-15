'use strict';

// Runs skills/drupal-gitlab/watch_pipeline.py against a fake `glab` on PATH
// that answers `glab api` from fixture JSON. Covers the 3 pipeline kinds an
// MR can get: merged-result (SHA of a temporary merge commit, not the pushed
// one), detached (refs/merge-requests/<iid>/head) and branch (source push).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { src } = require('./layout');
const script = src('skills/drupal-gitlab/watch_pipeline.py');
const fixtures = path.join(__dirname, 'fixtures/watch-pipeline');

const skip = spawnSync('python3', ['--version'], { encoding: 'utf8' }).status === 0 ? false : 'python3 not available';

// Answers `glab api ... <endpoint>` with fixture[endpoint]. A value of
// {"__sequence__": [...]} returns the next item per call, then repeats the last.
// An item "__fail__" makes that call fail, like a network blip.
const fakeGlab = `#!/usr/bin/env python3
import json, os, sys
endpoint = sys.argv[-1]
data = json.load(open(os.environ["FAKE_GLAB_FIXTURE"]))
if endpoint not in data:
    print("404 Not Found: " + endpoint, file=sys.stderr)
    sys.exit(1)
value = data[endpoint]
if isinstance(value, dict) and "__sequence__" in value:
    counter = os.path.join(os.environ["FAKE_GLAB_STATE"], "".join(c if c.isalnum() else "_" for c in endpoint))
    n = int(open(counter).read()) if os.path.exists(counter) else 0
    open(counter, "w").write(str(n + 1))
    value = value["__sequence__"][min(n, len(value["__sequence__"]) - 1)]
if value == "__fail__":
    print("connection reset: " + endpoint, file=sys.stderr)
    sys.exit(1)
print(json.dumps(value))
`;

function watch(t, fixture, ...args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-pipeline-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'glab'), fakeGlab, { mode: 0o755 });
  return spawnSync('python3', [script, '--project', 'project/ai', '--interval', '0', ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}${path.delimiter}${process.env.PATH}`,
      FAKE_GLAB_FIXTURE: path.join(fixtures, `${fixture}.json`),
      FAKE_GLAB_STATE: dir,
      PYTHONHASHSEED: '0',
    },
  });
}

test('merged-result: takes the MR pipeline after the push though its SHA differs', { skip }, t => {
  const r = watch(t, 'merged-result', '--mr', '12', '--since', '2026-12-01T10:00:00Z');
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /Pipeline #902 failed \(merge_request_event, refs\/merge-requests\/12\/merge/);
  assert.match(r.stdout, /Failed jobs:\n- phpunit \(test\): https:\/\/git\.drupalcode\.org\/project\/ai\/-\/jobs\/5001/);
  assert.match(r.stdout, /allowed to fail:\n- phpstan \(next major\)/);
  assert.doesNotMatch(r.stdout, /#880/);
});

test('detached: polls a running pipeline until it passes', { skip }, t => {
  const r = watch(t, 'detached', '--mr', '12', '--since', '2026-12-01T10:00:00Z');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Pipeline #950: running\nPipeline #950: success\n/);
  assert.match(r.stdout, /Pipeline #950 success \(merge_request_event, refs\/merge-requests\/12\/head/);
  assert.doesNotMatch(r.stdout, /Failed jobs/);
});

test('branch: finds the MR from its source branch and takes the newest pipeline', { skip }, t => {
  const r = watch(t, 'branch', '--branch', '3540491-fix');
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /Pipeline #970 canceled \(push, 3540491-fix/);
});

test('times out when no pipeline was created after the push', { skip }, t => {
  const r = watch(t, 'branch', '--mr', '12', '--since', '2026-12-01T11:00:00Z', '--timeout', '0');
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stdout, /Waiting for a pipeline on MR !12 created after 2026-12-01T11:00:00Z/);
  assert.match(r.stderr, /Timed out after 0s: no pipeline yet/);
});

test('a glab failure is an error, not a red pipeline', { skip }, t => {
  const r = watch(t, 'merged-result', '--mr', '99');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /glab api GET .*merge_requests\/99\/pipelines.* failed: 404/);
});

test('a glab failure mid-watch is retried, not fatal', { skip }, t => {
  const r = watch(t, 'flaky', '--mr', '12', '--since', '2026-12-01T10:00:00Z');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /WARN: glab api GET .* failed: connection reset.* \(retry 1\/3\)/);
  assert.match(r.stdout, /Pipeline #980 success/);
});

test('gives up with exit 2 once the retries run out', { skip }, t => {
  const r = watch(t, 'flaky', '--mr', '13', '--since', '2026-12-01T10:00:00Z', '--retries', '2');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /\(retry 2\/2\)\nERROR: glab api GET .* failed: connection reset/);
});

test('--skew lets a local clock run ahead of GitLab\'s', { skip }, t => {
  // The pipeline was created at 10:01:30, 30 s before the local --since.
  const r = watch(t, 'branch', '--mr', '12', '--since', '2026-12-01T10:02:00Z', '--timeout', '0');
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /Pipeline #970 canceled/);
  const strict = watch(t, 'branch', '--mr', '12', '--since', '2026-12-01T10:02:00Z', '--skew', '0', '--timeout', '0');
  assert.equal(strict.status, 3, strict.stderr);
});

const fakeHc = fs.readFileSync(path.join(__dirname, 'fixtures/fake-hc.py'), 'utf8');

function watchHc(t, env, fixture, ...args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-pipeline-hc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'glab'), fakeGlab, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'hc'), fakeHc, { mode: 0o755 });
  const base = { ...process.env };
  delete base.HC_TERMINAL_ID;
  const r = spawnSync('python3', [script, '--project', 'project/ai', '--interval', '0', ...args], {
    encoding: 'utf8',
    env: {
      ...base,
      ...env,
      PATH: `${dir}${path.delimiter}${process.env.PATH}`,
      FAKE_GLAB_FIXTURE: path.join(fixtures, `${fixture}.json`),
      FAKE_GLAB_STATE: dir,
      FAKE_HC_STATE: dir,
    },
  });
  const log = path.join(dir, 'hc.log');
  r.calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  return r;
}

test('--hc inside hc: watches in its own labeled terminal and keeps its exit code', { skip }, t => {
  const r = watchHc(t, { HC_TERMINAL_ID: 't46' }, 'merged-result', '--mr', '12', '--since', '2026-12-01T10:00:00Z', '--hc');
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /Running in hc terminal ci-ai-12/);
  assert.match(r.stdout, /Pipeline #902 failed/);
  assert.match(r.stdout, /Failed jobs:\n- phpunit/);
  const run = r.calls.find((c) => c[0] === 'run');
  assert.ok(run, JSON.stringify(r.calls));
  const opts = run.slice(0, run.indexOf('--'));
  for (const flag of ['--bg', '--outlive-parent', '--no-notify']) assert.ok(opts.includes(flag), flag);
  assert.equal(opts[opts.indexOf('--name') + 1], 'ci-ai-12');
  for (const label of ['herdr.space=sp1', 'herdr.tab=tb1', 'where=CI project/ai !12']) assert.ok(opts.includes(label), label);
  const inner = run.slice(run.indexOf('--') + 1);
  assert.ok(!inner.includes('--hc'), 'the inner watch must not start another terminal');
  assert.ok(inner.includes('--mr') && inner.includes('2026-12-01T10:00:00Z'));
  assert.deepEqual(r.calls.at(-1), ['rm', 'ci-ai-12']);
});

test('--hc outside hc: watches right here', { skip }, t => {
  const r = watchHc(t, {}, 'detached', '--mr', '12', '--since', '2026-12-01T10:00:00Z', '--hc');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Pipeline #950 success/);
  assert.deepEqual(r.calls, []);
});

test('--hc where the hc core is out of reach (sandbox): watches right here', { skip }, t => {
  const r = watchHc(t, { HC_TERMINAL_ID: 't46', FAKE_HC_DOWN: '1' }, 'detached', '--mr', '12', '--since', '2026-12-01T10:00:00Z', '--hc');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /hc core not reachable \(cannot open core start lock.*\): running here instead/);
  assert.match(r.stdout, /Pipeline #950 success/);
  assert.ok(!r.calls.some((c) => c[0] === 'run'), JSON.stringify(r.calls));
});

test('importing hc_job leaves no __pycache__ in the skill folder', { skip }, t => {
  const cache = path.join(path.dirname(script), '__pycache__');
  fs.rmSync(cache, { recursive: true, force: true });
  watch(t, 'detached', '--mr', '12', '--since', '2026-12-01T10:00:00Z');
  assert.ok(!fs.existsSync(cache), 'installs copy skill folders as they are');
});
