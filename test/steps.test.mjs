import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { failureExcerpt, listRepoChanges } from '../src/output.mjs';
import { filesId, runSteps, stepReport } from '../src/steps.mjs';
import { commit, git, read, repo, tempDir, writeTree } from './helpers.mjs';

const NODE = JSON.stringify(process.execPath);

function addCommit(root, file) {
  writeTree(root, { [file]: `${file}\n` });
  commit(root, file);
}

/** A step that leaves a mark outside the repo each time it really runs. */
function counted(code = 0) {
  const log = join(tempDir(), 'runs.log');
  writeFileSync(log, '');
  const script = join(tempDir(), 'step.mjs');
  writeFileSync(script, `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(log)}, 'x');\nprocess.exit(${code});\n`);
  return { step: { label: 'counted', command: `${NODE} ${JSON.stringify(script)}` }, runs: () => readFileSync(log, 'utf8').length };
}

test('a child of an epic branch is compared with the epic, not with develop', () => {
  const root = repo();
  git(root, 'switch', '-q', '-c', 'epic/one');
  addCommit(root, 'epic.txt');
  git(root, 'switch', '-q', '-c', 'feat/child');
  addCommit(root, 'child.txt');
  const changes = listRepoChanges(root, ['develop', 'epic/*']);
  assert.equal(changes.base, 'epic/one');
  assert.deepEqual(changes.files, ['child.txt']);
});

test('a branch cut from develop is compared with develop while an epic is open', () => {
  const root = repo();
  git(root, 'switch', '-q', '-c', 'epic/one');
  addCommit(root, 'epic.txt');
  git(root, 'switch', '-q', 'develop');
  git(root, 'switch', '-q', '-c', 'feat/daily');
  addCommit(root, 'daily.txt');
  assert.equal(listRepoChanges(root, ['develop', 'epic/*']).base, 'develop');
});

test('an epic branch is not its own base', () => {
  const root = repo();
  git(root, 'switch', '-q', '-c', 'epic/one');
  addCommit(root, 'epic.txt');
  git(root, 'update-ref', 'refs/remotes/origin/epic/one', 'HEAD');
  const changes = listRepoChanges(root, ['develop', 'origin/epic/*', 'epic/*']);
  assert.equal(changes.base, 'develop');
  assert.deepEqual(changes.files, ['epic.txt']);
});

test('without a pattern the first base that exists is used', () => {
  const root = repo();
  git(root, 'switch', '-q', '-c', 'main');
  addCommit(root, 'main.txt');
  git(root, 'switch', '-q', '-c', 'feat/x');
  assert.equal(listRepoChanges(root, ['missing', 'develop', 'main']).base, 'develop');
  assert.equal(listRepoChanges(root, ['missing']).base, 'none');
});

test('failureExcerpt shows the failures, not errors logged by passing tests', () => {
  const noise = 'RepositoryError: disk fault\n  at x\n'.repeat(100);
  for (const heading of [' Failed Tests 1 ', ' Failed Suites 1 ', '\u2716 failing tests:', 'Summary of all failing tests']) {
    assert.ok(failureExcerpt(`${noise}${heading}\nthe real failure\n`).startsWith(heading.trim()), heading);
  }
});

test('failureExcerpt drops colour codes', () => {
  const esc = String.fromCharCode(27);
  assert.equal(failureExcerpt(`${esc}[31mFAIL${esc}[39m  a\n`), 'FAIL  a');
});

test('every step runs, also after a failure, and the report names each failure', async () => {
  const root = repo();
  const bad = counted(1);
  const good = counted();
  const results = await runSteps(
    [{ ...bad.step, label: 'first' }, { ...good.step, label: 'second' }, { label: 'third', command: `${NODE} -e "console.error('Error: broke'); process.exit(2)"` }],
    { cwd: root },
  );
  assert.deepEqual(results.map(({ label, ok }) => [label, ok]), [['first', false], ['second', true], ['third', false]]);
  assert.equal(good.runs(), 1);
  const report = stepReport('check', 'scope', results, 1500);
  assert.equal(report.code, 1);
  assert.match(report.lines[0], /^check: fail in 1\.5 s \(scope; 1 passed, failed: first, third\)$/);
  assert.match(report.lines.join('\n'), /## third\nError: broke/);
});

/** Two steps that each wait for the other to have started, so they pass only side by side. */
function meetingSteps(waitMs) {
  const dir = tempDir();
  const script = join(dir, 'meet.mjs');
  writeFileSync(
    script,
    `import { existsSync, writeFileSync } from 'node:fs';
const [mine, other] = process.argv.slice(2).map((name) => ${JSON.stringify(dir)} + '/' + name);
writeFileSync(mine, '');
const end = Date.now() + ${waitMs};
const look = () => (existsSync(other) ? process.exit(0) : Date.now() > end ? process.exit(1) : setTimeout(look, 20));
look();
`,
  );
  return [['a', 'b'], ['b', 'a']].map(([mine, other]) => ({ label: mine, command: `${NODE} ${JSON.stringify(script)} ${mine} ${other}` }));
}

test('two jobs run two steps side by side', async () => {
  const results = await runSteps(meetingSteps(20_000), { cwd: repo(), jobs: 2 });
  assert.deepEqual(results.map(({ ok }) => ok), [true, true]);
});

test('one job runs one step at a time', async () => {
  const results = await runSteps(meetingSteps(200), { cwd: repo(), jobs: 1 });
  assert.deepEqual(results.map(({ ok }) => ok), [false, true]);
});

test('steps in the same lane never run together, and all of them run', async () => {
  const lane = meetingSteps(200).map((step) => ({ ...step, lane: 'tests' }));
  const other = { label: 'other', command: `${NODE} -e ""` };
  const results = await runSteps([...lane, other], { cwd: repo(), jobs: 3 });
  assert.deepEqual(results.map(({ label, ok }) => [label, ok]), [['a', false], ['b', true], ['other', true]]);
});

test('a pass is one line with the time of each step', () => {
  const report = stepReport('check', '2 file(s)', [
    { label: 'lint', ok: true, text: 'noise', ms: 5200, reused: false },
    { label: 'types', ok: true, text: '', ms: 0, reused: true },
  ], 12_400);
  assert.deepEqual(report, { code: 0, lines: ['check: ok in 12 s (2 file(s); lint 5.2 s, types already passed)'] });
});

test('the failure blocks share one line limit', () => {
  const text = `FAIL x\n${'line\n'.repeat(500)}`;
  const failed = Array.from({ length: 3 }, (_, i) => ({ label: `s${i}`, ok: false, text, ms: 1, reused: false }));
  assert.ok(stepReport('check', 's', failed, 1).lines.join('\n').split('\n').length < 140);
});

test('reuse skips a step that passed on the same files, also after a commit', async () => {
  const root = repo();
  const { step, runs } = counted();
  writeTree(root, { 'a.txt': 'edited\n', 'new.txt': 'new\n' });
  await runSteps([step], { cwd: root });
  commit(root, 'same content');
  const [result] = await runSteps([step], { cwd: root, reuse: true });
  assert.equal(result.reused, true);
  assert.equal(runs(), 1);
});

test('reuse runs the step again after an edit, a new file or another install', async () => {
  const root = repo({ 'a.txt': 'a\n', '.gitignore': 'node_modules\n' });
  const { step, runs } = counted();
  await runSteps([step], { cwd: root });
  const edits = [{ 'a.txt': 'b\n' }, { 'new.txt': 'n\n' }, { 'node_modules/.package-lock.json': '{}' }];
  for (const [index, edit] of edits.entries()) {
    writeTree(root, edit);
    await runSteps([step], { cwd: root, reuse: true });
    assert.equal(runs(), index + 2);
  }
});

test('env is set for its own step only, and counts for reuse', async () => {
  const root = repo();
  const command = `${NODE} -e "process.exit(process.env.KIT_TEST_ENV === 'on' ? 0 : 1)"`;
  const results = await runSteps([{ label: 'with', command, env: { KIT_TEST_ENV: 'on' } }, { label: 'without', command }], { cwd: root });
  assert.deepEqual(results.map(({ ok }) => ok), [true, false]);
  const [again] = await runSteps([{ label: 'without', command }], { cwd: root, reuse: true });
  assert.equal(again.ok, false);
});

test('a failed step is never reused, and without reuse every step runs', async () => {
  const root = repo();
  const bad = counted(1);
  const good = counted();
  for (let i = 0; i < 2; i++) await runSteps([bad.step], { cwd: root, reuse: true });
  for (let i = 0; i < 2; i++) await runSteps([good.step], { cwd: root });
  assert.equal(bad.runs(), 2);
  assert.equal(good.runs(), 2);
});

test('a pass is not recorded when the files changed during the run', async () => {
  const root = repo();
  const script = join(tempDir(), 'edit.mjs');
  writeFileSync(script, `import { appendFileSync } from 'node:fs';\nappendFileSync('a.txt', 'x');\n`);
  const step = { label: 'edits', command: `${NODE} ${JSON.stringify(script)}` };
  await runSteps([step], { cwd: root });
  const [again] = await runSteps([step], { cwd: root, reuse: true });
  assert.equal(again.reused, false);
});

test('filesId leaves the index and the object store as they were', () => {
  const root = repo();
  writeTree(root, { 'new.txt': 'n\n' });
  appendFileSync(join(root, 'a.txt'), 'more\n');
  const state = () => [git(root, 'status', '--porcelain'), git(root, 'count-objects')];
  const before = state();
  assert.match(filesId(root), /^[0-9a-f]{64}$/);
  assert.deepEqual(state(), before);
  assert.equal(read(root, 'new.txt'), 'n\n');
  assert.equal(filesId(tempDir()), null);
});

test('a step that needs a failed one is not run, and the report names it apart', async () => {
  const [bad, after, last] = [counted(1), counted(), counted()];
  const steps = [
    { ...bad.step, label: 'build' },
    { ...after.step, label: 'e2e', needs: ['build'] },
    { ...last.step, label: 'smoke', needs: ['e2e', 'not in this plan'] },
  ];
  const results = await runSteps(steps, { cwd: tempDir(), jobs: 3 });
  assert.deepEqual([bad.runs(), after.runs(), last.runs()], [1, 0, 0]);
  const { code, lines } = stepReport('verify', 'all', results, 0);
  assert.equal(code, 1);
  assert.match(lines.join('\n'), /failed: build; not run: e2e, smoke/);
});

test('a step waits for the one it needs, and later free steps go first', async () => {
  const ended = [];
  const step = (label, extra = {}) => ({ label, command: `${NODE} -e "setTimeout(() => {}, 100)"`, ...extra });
  await runSteps([step('build', { lane: 'x' }), step('e2e', { lane: 'x', needs: ['build'] }), step('lint')], {
    cwd: tempDir(),
    jobs: 3,
    onEnd: ({ label }) => ended.push(label),
  });
  assert.equal(ended.at(-1), 'e2e');
  assert.equal(ended.length, 3);
});

test('a step with reuse false runs again on the same files', async () => {
  const root = repo();
  const { step, runs } = counted();
  await runSteps([{ ...step, reuse: false }], { cwd: root, reuse: true });
  await runSteps([{ ...step, reuse: false }], { cwd: root, reuse: true });
  assert.equal(runs(), 2);
});

test('the output of a step is passed on while it runs', async () => {
  let text = '';
  const started = [];
  const step = { label: 'talk', command: `${NODE} -e "console.log('hello')"` };
  await runSteps([step], { cwd: tempDir(), onStart: ({ label }) => started.push(label), onOutput: (chunk) => (text += chunk) });
  assert.deepEqual(started, ['talk']);
  assert.match(text, /hello/);
});
