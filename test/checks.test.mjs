import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { CHECK, VERIFY, checkBases, configErrors, defaultJobs, parseCheckArgs, planChecks, vitestRelated } from '../src/checks.mjs';
import { commit, git, repo, tempDir, writeTree } from './helpers.mjs';

const related = vitestRelated({ dir: 'app/', command: 'vitest', wide: 3 });
const config = {
  steps: [
    { id: 'docs', always: true, wave: 'static' },
    { id: 'lint', wave: 'static' },
    { id: 'rules', command: 'vitest run src/rules', within: 'unit', wave: 'app' },
    { id: 'unit', slow: true, related, wave: 'app' },
    { id: 'build', slow: true, wave: 'browser' },
    { id: 'e2e', slow: true, needs: ['build'], wave: 'browser' },
  ],
  paths: [
    [/\.md$/, []],
    [/^app\/src\/rules\//, ['lint', 'rules', 'unit']],
    [/^app\//, ['lint', 'unit', 'browser']],
  ],
};
const plan = (mode, files, more = {}) => planChecks(config, { mode, files, base: 'develop', ...more });
const labels = ({ steps }) => steps.map((step) => step.label).sort();

test('check:agent runs the fast steps of a change and the tests related to it', () => {
  const { steps, left, every } = plan(CHECK, ['app/src/a.ts']);
  assert.deepEqual(labels({ steps }), ['docs', 'lint', 'unit']);
  assert.match(steps.find((step) => step.label === 'unit').command, /^vitest related --run --passWithNoTests "?src\/a\.ts/);
  assert.deepEqual(left, ['rules', 'build', 'e2e']);
  assert.equal(every, '');
});

test('verify adds the slow steps, which wait for every fast one', () => {
  const { steps } = plan(VERIFY, ['app/src/a.ts']);
  assert.deepEqual(labels({ steps }), ['build', 'docs', 'e2e', 'lint', 'unit']);
  assert.equal(steps.find((step) => step.label === 'unit').command, 'npm run --silent unit');
  assert.deepEqual(steps.find((step) => step.label === 'e2e').needs, ['docs', 'lint', 'build']);
  assert.deepEqual(steps.slice(0, 2).map((step) => step.slow), [false, false]);
});

test('a docs change runs only the steps that always run', () => {
  assert.deepEqual(labels(plan(CHECK, ['README.md'])), ['docs']);
  assert.deepEqual(labels(plan(VERIFY, ['README.md'])), ['docs']);
});

test('no base, no change or an unknown file runs every step', () => {
  const all = ['build', 'docs', 'e2e', 'lint', 'unit'];
  for (const [files, base, why] of [
    [['README.md'], 'none', /no base/],
    [[], 'develop', /no change/],
    [['README.md', 'odd.txt'], 'develop', /odd\.txt/],
  ]) {
    const verify = plan(VERIFY, files, { base });
    assert.match(verify.every, why);
    assert.deepEqual(labels(verify), all);
    const check = plan(CHECK, files, { base });
    assert.deepEqual(labels(check), ['docs', 'lint', 'unit']);
    assert.equal(check.steps.find((step) => step.label === 'unit').command, 'npm run --silent unit');
  }
});

test('a step held by a whole suite runs only without that suite', () => {
  assert.deepEqual(labels(plan(CHECK, ['app/src/rules/a.ts'])), ['docs', 'lint', 'rules', 'unit']);
  assert.deepEqual(labels(plan(VERIFY, ['app/src/rules/a.ts'])), ['docs', 'lint', 'unit']);
});

test('a wave runs its own steps, whatever changed', () => {
  assert.deepEqual(labels(plan(VERIFY, [], { waves: ['browser'] })), ['build', 'e2e']);
  assert.deepEqual(labels(plan(VERIFY, [], { waves: ['static'] })), ['docs', 'lint']);
});

test('vitestRelated picks specs, related tests, the whole suite or nothing', () => {
  const pick = (files, existing = files) => related(files, existing);
  assert.match(pick(['app/src/a.spec.ts']), /^vitest run /);
  assert.equal(pick(['other/src/a.ts', 'app/README.md']), null);
  assert.equal(pick(['app/vitest.config.ts']), undefined, 'config');
  assert.equal(pick(['app/src/a.ts'], []), undefined, 'deleted');
  assert.equal(pick(['a', 'b', 'c', 'd'].map((name) => `app/src/${name}.ts`)), undefined, 'wide');
});

test('verify compares with the integration branch, check:agent with an epic too', () => {
  assert.deepEqual(checkBases(VERIFY, 'main'), ['origin/main', 'main']);
  assert.deepEqual(checkBases(CHECK), ['origin/develop', 'develop', 'origin/epic/*', 'epic/*']);
});

test('arguments work with and without dashes', () => {
  const waves = ['static', 'app'];
  for (const argv of [['--wave', 'static,app'], ['--wave=static,app'], ['wave', 'static', 'app'], ['wave', 'static app']]) {
    assert.deepEqual(parseCheckArgs(argv, waves).waves, waves, argv.join(' '));
  }
  const args = parseCheckArgs(['all', '--dry-run', 'verbose'], waves);
  assert.deepEqual([args.all, args.dryRun, args.verbose, args.error], [true, true, true, '']);
  for (const argv of [['wave'], ['wave', 'nope'], ['wave', 'app,nope'], ['fast'], ['all', 'wave', 'app']]) {
    assert.notEqual(parseCheckArgs(argv, waves).error, '', argv.join(' '));
  }
});

test('a config with a repeated id or an unknown name is refused', () => {
  assert.deepEqual(configErrors(config), []);
  const errors = configErrors({
    steps: [{ id: 'a', needs: ['b'] }, { id: 'b' }, { id: 'b', within: 'gone' }],
    paths: [[/x/, ['typo']]],
  }).join('\n');
  for (const wanted of [/"b" is listed twice/, /names "gone"/, /names "typo"/, /must come before/]) assert.match(errors, wanted);
});

test('VERIFY_JOBS sets the number of steps at once', () => {
  assert.equal(defaultJobs({ VERIFY_JOBS: '7' }, 2), 7);
  assert.equal(defaultJobs({}, 16), 4);
  assert.equal(defaultJobs({ VERIFY_JOBS: 'x' }, 1), 1);
});

/** A repo on a branch, with one fast and one slow step, and the script that runs its gates. */
function gates({ lint = 0, file = 'src/a.txt' } = {}) {
  const root = repo({ 'README.md': 'x\n' });
  git(root, 'switch', '-q', '-c', 'feat/x');
  writeTree(root, { [file]: 'a\n' });
  commit(root, 'change');
  const script = join(tempDir(), 'checks.mjs');
  const engine = pathToFileURL(join(import.meta.dirname, '../src/checks.mjs'));
  writeTree(join(script, '..'), {
    'checks.mjs': `import { runChecks } from ${JSON.stringify(engine)};
const node = JSON.stringify(process.execPath);
const say = (word, code) => \`\${node} -e "console.log('\${word}'); process.exit(\${code})"\`;
const steps = [
  { id: 'lint', wave: 'static', command: say('lint says', ${lint}) },
  { id: 'e2e', wave: 'browser', slow: true, command: say('e2e says', 0) },
];
const [mode, ...argv] = process.argv.slice(2);
await runChecks({ steps, paths: [[/^src\\//, ['lint', 'e2e']]] }, { mode, argv });
`,
  });
  return (args, env = {}) => {
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '', ...env },
    });
    return { code: result.status, text: result.stdout + result.stderr, root };
  };
}

test('a pass is one line, and verify does not repeat what check:agent passed', () => {
  const run = gates();
  const check = run([CHECK]);
  assert.equal(check.code, 0, check.text);
  assert.match(check.text, /^check:agent: ok .*lint[^\n]*\n$/);
  assert.doesNotMatch(check.text, /e2e/);
  const verify = run([VERIFY]);
  assert.equal(verify.code, 0, verify.text);
  assert.match(verify.text, /^verify: ok [^\n]*\n$/);
  const log = readFileSync(join(verify.root, '.git/agent-kit-logs/verify.log'), 'utf8');
  assert.match(log, /## lint: already passed/);
  assert.match(log, /e2e says/);
  run([VERIFY, 'all']);
  assert.match(readFileSync(join(verify.root, '.git/agent-kit-logs/verify.log'), 'utf8'), /lint says/);
});

test('a failure shows the error and the log, and stops before the slow steps', () => {
  const { code, text } = gates({ lint: 1 })([VERIFY]);
  assert.equal(code, 1);
  assert.match(text, /failed: lint; not run: e2e/);
  assert.match(text, /lint says/);
  assert.match(text, /full log: \.git\/agent-kit-logs\/verify\.log/);
});

test('dry-run prints the plan, verbose the output, and a bad argument is an error', () => {
  const run = gates({ file: 'odd.txt' });
  const dry = run([VERIFY, 'dry-run']);
  assert.equal(dry.code, 0);
  assert.match(dry.text, /every step: no rule for odd\.txt/);
  assert.match(dry.text, /\$ lint \(static\): /);
  assert.match(run([VERIFY, '--verbose', '--wave', 'static']).text, /==> lint\n[^]*lint says/);
  const typo = run([VERIFY, '--wave', 'typo']);
  assert.equal(typo.code, 2);
  assert.match(typo.text, /unknown wave "typo"/);
});

test('on GitHub a failed step is named on the run page and in the summary', () => {
  const summary = join(tempDir(), 'summary.md');
  const { text } = gates({ lint: 1 })([VERIFY], { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary });
  assert.match(text, /::error title=verify step failed::lint failed/);
  assert.doesNotMatch(text, /::error[^\n]*e2e/);
  assert.match(readFileSync(summary, 'utf8'), /\| `e2e` \| not run \|/);
});
