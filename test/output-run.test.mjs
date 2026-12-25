import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { combineChanges, failureExcerpt, parseNameList, quoteArg, runQuiet } from '../src/output.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NODE = JSON.stringify(process.execPath);

test('failureExcerpt starts at the first error line', () => {
  const text = 'compiling\nall good\nError: boom\n  at x\n';
  assert.equal(failureExcerpt(text), 'Error: boom\n  at x');
});

test('failureExcerpt starts at the file of an ESLint error, not at the noise before it', () => {
  const text = `${'noise\n'.repeat(100)}src/a.ts\n  12:5  error  'x' is never used  no-unused-vars\n\n\u2716 1 problem\n`;
  assert.equal(failureExcerpt(text), "src/a.ts\n  12:5  error  'x' is never used  no-unused-vars\n\n\u2716 1 problem");
});

test('failureExcerpt starts at a Prettier [warn] line', () => {
  const text = 'Checking formatting...\n[warn] src/a.ts\n[warn] Code style issues found in the above file.\n';
  assert.equal(failureExcerpt(text), '[warn] src/a.ts\n[warn] Code style issues found in the above file.');
});

test('failureExcerpt starts at a heavy X failure marker', () => {
  assert.equal(failureExcerpt('ok\nok\n\u2716 2 tests failed\nmore\n'), '\u2716 2 tests failed\nmore');
});

test('failureExcerpt caps at max lines and says how many were cut', () => {
  const text = ['FAIL a', ...Array.from({ length: 10 }, (_, i) => `line ${i}`)].join('\n');
  assert.equal(failureExcerpt(text, 3), 'FAIL a\nline 0\nline 1\n... 8 more lines');
});

test('failureExcerpt falls back to the tail when no line looks like an error', () => {
  const text = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n');
  const excerpt = failureExcerpt(text).split('\n');
  assert.equal(excerpt.length, 80);
  assert.equal(excerpt[0], 'line 20');
});

test('parseNameList trims, dedupes and uses forward slashes', () => {
  assert.deepEqual(parseNameList('a\\b.ts\r\n a\\b.ts \n\nc.ts\n'), ['a/b.ts', 'c.ts']);
});

test('combineChanges keeps first-seen order without duplicates', () => {
  assert.deepEqual(combineChanges(['a', 'b'], ['b', 'c'], ['a']), ['a', 'b', 'c']);
});

test('quoteArg wraps in double quotes and drops embedded ones', () => {
  assert.equal(quoteArg('src/a "b".ts'), '"src/a b.ts"');
});

test('runQuiet captures output and exit status', () => {
  const pass = runQuiet(`${NODE} -e "console.log('hi')"`);
  assert.equal(pass.ok, true);
  assert.match(pass.text, /hi/);
  const fail = runQuiet(`${NODE} -e "console.error('Error: nope'); process.exit(3)"`);
  assert.equal(fail.ok, false);
  assert.match(fail.text, /Error: nope/);
});

function agentRun(...args) {
  return spawnSync(process.execPath, [join(ROOT, 'bin/agent-run.mjs'), ...args], { encoding: 'utf8' });
}

test('agent-run prints one line on a pass', () => {
  const result = agentRun('--', NODE, '-e', '"console.log(1); console.log(2)"');
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim().split('\n').length, 1);
  assert.match(result.stdout, /^ok: /);
});

test('agent-run prints the error block on a failure and exits 1', () => {
  const result = agentRun('--', NODE, '-e', '"console.log(\'noise\'); console.error(\'Error: broke\'); process.exit(1)"');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^fail: /);
  assert.match(result.stderr, /Error: broke/);
  const excerpt = result.stderr.split('\n').slice(1).join('\n');
  assert.equal(excerpt.trim(), 'Error: broke', 'output before the first error line is dropped');
});

test('agent-run without a command prints usage and exits 2', () => {
  const result = agentRun();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: agent-run -- <command>/);
});

test('an ESLint excerpt names the file of its first error', () => {
  const log = ['> lint', '', '/repo/ok.mjs', '  1:1  warning  meh  rule', '', '/repo/a.mjs', '  3:2  warning  meh  rule', '  4:5  error  bad  rule', ''].join('\n');
  assert.equal(failureExcerpt(log).split('\n')[0], '/repo/a.mjs');
  assert.match(failureExcerpt('4:5  error  bad  rule'), /^4:5/);
});
