import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { failureExcerpt } from './output.mjs';

const FAILURE_LINES = 120;

/**
 * Run steps (`{ label, command, env, lane }`) side by side, at most `jobs` at a
 * time, in list order. Two steps with the same `lane` never run together. Every
 * step runs, also after a failure. Put the slowest first.
 *
 * A step that passes is recorded for the exact files it ran on. With `reuse`,
 * a step already recorded for the same files is not run again.
 */
export async function runSteps(steps, { cwd = process.cwd(), jobs = 2, reuse = false } = {}) {
  const before = filesId(cwd);
  const passed = reuse && before ? readPasses(cwd, before) : [];
  const results = new Array(steps.length);
  const waiting = steps.map((_, index) => index);
  const busy = new Set();
  const worker = async () => {
    for (;;) {
      // Nothing free: the worker on the busy lane takes what is left of it.
      const at = waiting.findIndex((index) => !busy.has(steps[index].lane));
      if (at < 0) return;
      const [index] = waiting.splice(at, 1);
      const { label, command, env = {}, lane } = steps[index];
      if (lane) busy.add(lane);
      const key = passKey(steps[index]);
      results[index] = passed.includes(key)
        ? { label, key, ok: true, text: '', ms: 0, reused: true }
        : { label, key, ...(await runStep(command, cwd, env)), reused: false };
      busy.delete(lane);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, steps.length)) }, worker));

  const ran = results.filter((result) => result.ok && !result.reused).map((result) => result.key);
  if (ran.length > 0 && before && before === filesId(cwd)) recordPasses(cwd, before, ran);
  return results;
}

/**
 * The exit code and the lines to print. A pass is one line. A failure names
 * every failed step with its error block; the blocks share one line limit.
 */
export function stepReport(name, scope, results, ms) {
  const failed = results.filter((result) => !result.ok);
  const ran = results.map(({ label, ms: time, reused }) => `${label} ${reused ? 'already passed' : seconds(time)}`);
  if (failed.length === 0) {
    return { code: 0, lines: [`${name}: ok in ${seconds(ms)} (${scope}; ${ran.join(', ')})`] };
  }
  const max = Math.max(30, Math.floor(FAILURE_LINES / failed.length));
  const passed = results.length - failed.length;
  return {
    code: 1,
    lines: [
      `${name}: fail in ${seconds(ms)} (${scope}; ${passed} passed, failed: ${failed.map(({ label }) => label).join(', ')})`,
      ...failed.map(({ label, text }) => `\n## ${label}\n${failureExcerpt(text, max)}`),
    ],
  };
}

function seconds(ms) {
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

/** What a recorded pass stands for: the command and the variables set for it. */
function passKey({ command, env = {} }) {
  return [...Object.entries(env).map(([name, value]) => `${name}=${value}`), command].join(' ');
}

function runStep(command, cwd, env) {
  return new Promise((done) => {
    const start = performance.now();
    const out = [];
    const err = [];
    const end = (ok, extra = '') =>
      done({
        ok,
        text: `${Buffer.concat(out).toString('utf8')}${Buffer.concat(err).toString('utf8')}${extra}`,
        ms: performance.now() - start,
      });
    const child = spawn(command, { cwd, env: { ...process.env, ...env }, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', (error) => end(false, `Error: ${error.message}`));
    child.on('close', (code) => end(code === 0));
  });
}

/**
 * One id for the content of every file git does not ignore, committed or not,
 * plus the Node version and the installed packages. Committing does not change
 * it. Works on a copy of the index and a scratch object folder, so the repo is
 * left as it was. Null outside a git worktree.
 */
export function filesId(cwd) {
  const git = (args, env = process.env) => spawnSync('git', args, { cwd, env, encoding: 'utf8', windowsHide: true });
  const paths = git(['rev-parse', '--show-toplevel', '--git-path', 'index', '--git-path', 'objects']);
  if (paths.status !== 0) return null;
  const [top, index, objects] = paths.stdout.trim().split(/\r?\n/);
  const scratch = mkdtempSync(join(tmpdir(), 'agent-kit-id-'));
  try {
    const env = {
      ...process.env,
      GIT_INDEX_FILE: join(scratch, 'index'),
      GIT_OBJECT_DIRECTORY: join(scratch, 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: resolve(cwd, objects),
    };
    mkdirSync(env.GIT_OBJECT_DIRECTORY);
    if (existsSync(resolve(cwd, index))) copyFileSync(resolve(cwd, index), env.GIT_INDEX_FILE);
    if (git(['-C', top, 'add', '--all'], env).status !== 0) return null;
    const tree = git(['write-tree'], env);
    if (tree.status !== 0) return null;
    const installed = join(cwd, 'node_modules/.package-lock.json');
    return createHash('sha256')
      .update(tree.stdout.trim())
      .update(process.version)
      .update(existsSync(installed) ? readFileSync(installed) : '')
      .digest('hex');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Kept in the git folder: never committed, and separate for each worktree. */
function passesFile(cwd) {
  const result = spawnSync('git', ['rev-parse', '--git-path', 'agent-kit-passes.json'], { cwd, encoding: 'utf8' });
  return resolve(cwd, result.stdout.trim());
}

function readPasses(cwd, id) {
  try {
    const saved = JSON.parse(readFileSync(passesFile(cwd), 'utf8'));
    return saved.id === id && Array.isArray(saved.passed) ? saved.passed : [];
  } catch {
    return [];
  }
}

function recordPasses(cwd, id, keys) {
  const passed = [...new Set([...readPasses(cwd, id), ...keys])];
  writeFileSync(passesFile(cwd), `${JSON.stringify({ id, passed }, null, 2)}\n`);
}
