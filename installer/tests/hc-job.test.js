'use strict';

// Runs skills/drupal-gitlab/hc_job.py with a fake `ddev` and a fake `hc`
// (fixtures/fake-hc.py) on PATH. The script must run PHPUnit in its own hc
// terminal inside herdr-core, right here anywhere else (including a sandbox
// that can't reach the core), and nothing but `ddev exec ... phpunit`.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { src } = require('./layout');
const script = src('skills/drupal-gitlab/hc_job.py');

const skip = spawnSync('python3', ['--version'], { encoding: 'utf8' }).status === 0 ? false : 'python3 not available';

// Prints its arguments and exits with $FAKE_DDEV_CODE.
const fakeDdev = `#!/bin/sh
echo "ddev $* (in $(basename "$PWD"))"
exit "\${FAKE_DDEV_CODE:-0}"
`;

function job(t, env, ...args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-job-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'ddev'), fakeDdev, { mode: 0o755 });
  fs.copyFileSync(path.join(__dirname, 'fixtures/fake-hc.py'), path.join(dir, 'hc'));
  fs.chmodSync(path.join(dir, 'hc'), 0o755);
  const base = { ...process.env };
  delete base.HC_TERMINAL_ID;
  fs.mkdirSync(path.join(dir, 'site1'));
  const PATH = `${dir}${path.delimiter}${process.env.PATH}`;
  const r = spawnSync('python3', [script, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...base, ...env, PATH, FAKE_HC_STATE: dir },
  });
  r.path = PATH;
  const log = path.join(dir, 'hc.log');
  r.calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  return r;
}

const kernel = ['--', 'ddev', 'exec', 'env', 'SIMPLETEST_DB=mysql://db:db@db/db', 'SIMPLETEST_BASE_URL=https://x.ddev.site',
  'phpunit', '-c', 'core/phpunit.xml.dist', 'modules/contrib/ai/tests/src/Kernel'];

test('inside hc: runs in its own labeled terminal and keeps the exit code', { skip }, t => {
  const r = job(t, { HC_TERMINAL_ID: 't46', FAKE_DDEV_CODE: '1' }, '--cwd', 'site1', '--name', 'ai-kernel', '--where', 'Kernel ai', ...kernel);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /Running in hc terminal test-ai-kernel \(hc read test-ai-kernel\)/);
  assert.match(r.stdout, /ddev exec env SIMPLETEST_DB=\S+ SIMPLETEST_BASE_URL=\S+ phpunit -c core\/phpunit\.xml\.dist/);
  const run = r.calls.find((c) => c[0] === 'run');
  assert.ok(run, JSON.stringify(r.calls));
  const opts = run.slice(0, run.indexOf('--'));
  for (const flag of ['--bg', '--outlive-parent', '--no-notify']) assert.ok(opts.includes(flag), flag);
  assert.equal(opts[opts.indexOf('--name') + 1], 'test-ai-kernel');
  assert.equal(path.basename(opts[opts.indexOf('--cwd') + 1]), 'site1', 'ddev runs in the site root');
  for (const label of ['herdr.space=sp1', 'herdr.tab=tb1', 'where=Kernel ai']) assert.ok(opts.includes(label), label);
  // The terminal gets the core's environment, so the caller's PATH goes along.
  const inner = run.slice(run.indexOf('--') + 1);
  assert.deepEqual(inner.slice(0, 2), ['env', `PATH=${r.path}`]);
  assert.deepEqual(inner.slice(2), kernel.slice(1));
  assert.deepEqual(r.calls.at(-1), ['rm', 'test-ai-kernel']);
});

test('outside hc: runs right here', { skip }, t => {
  const r = job(t, { FAKE_DDEV_CODE: '0' }, '--cwd', 'site1', '--name', 'ai-unit', '--', 'ddev', 'exec', 'phpunit', 'tests/src/Unit');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'ddev exec phpunit tests/src/Unit (in site1)\n');
  assert.deepEqual(r.calls, []);
});

test('hc core out of reach (sandbox): runs right here', { skip }, t => {
  const r = job(t, { HC_TERMINAL_ID: 't46', FAKE_HC_DOWN: '1', FAKE_DDEV_CODE: '3' }, '--name', 'ai-unit', '--', 'ddev', 'exec', 'phpunit', 'x');
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /hc core not reachable \(cannot open core start lock.*\): running here instead/);
  assert.match(r.stdout, /ddev exec phpunit x/);
  assert.ok(!r.calls.some((c) => c[0] === 'run'), JSON.stringify(r.calls));
});

// An allow rule for hc_job.py must not approve more than `ddev exec phpunit *` does.
const refused = [
  ['ddev', 'exec', 'bash', '-c', 'phpunit'],
  ['ddev', 'composer', 'require', 'drupal/x'],
  ['ddev', 'exec', 'env', 'LD_PRELOAD=/tmp/x.so', 'phpunit'],
  ['ddev', 'exec', 'env', 'PATH=/tmp', 'phpunit'],
  ['ddev', 'exec', '-s', 'db', 'phpunit'],
  ['sh', '-c', 'ddev exec phpunit'],
  ['git', 'push'],
  [],
];
for (const argv of refused) test(`refuses: ${argv.join(' ') || '(nothing)'}`, { skip }, t => {
  const r = job(t, { HC_TERMINAL_ID: 't46' }, '--name', 'x', '--', ...argv);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /only runs `ddev exec/);
  assert.deepEqual(r.calls, []);
});

test('refuses a --cwd that is not a folder', { skip }, t => {
  const r = job(t, {}, '--cwd', 'missing', '--name', 'x', '--', 'ddev', 'exec', 'phpunit');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--cwd is not a folder: missing/);
});
