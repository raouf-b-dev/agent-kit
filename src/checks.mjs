/**
 * One engine for both gates of a repo. The repo gives one list of steps and one
 * table from paths to steps; `check:agent` runs the fast ones a change can
 * break, `verify` the fast and the slow ones.
 */
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { performance } from 'node:perf_hooks';
import { finish, listRepoChanges, quoteArg } from './output.mjs';
import { gitFile, runSteps, seconds, stepReport } from './steps.mjs';

export const CHECK = 'check:agent';
export const VERIFY = 'verify';

const CODE = /\.[cm]?[jt]sx?$/;
const SPEC = /\.(spec|test)\.[cm]?[jt]sx?$/;

/**
 * @typedef {object} CheckStep
 * @property {string} id          name, and the npm script it runs without a `command`
 * @property {string} [command]
 * @property {string} [wave]      group for `--wave`; the first step of a wave sets its place
 * @property {boolean} [slow]     only `verify` runs it, after every fast step passed
 * @property {(files: string[], existing: string[]) => string | null | undefined} [related]
 *   Command for the tests of the changed files, which `check:agent` runs in
 *   place of a slow whole suite. Null: nothing to run. Undefined: run the suite.
 * @property {boolean} [always]   runs for every change
 * @property {string} [within]    id of a whole suite that already holds this step
 * @property {string[]} [needs]   ids that must pass first
 * @property {string} [lane]      two steps of one lane never run together; slow steps share `heavy`
 * @property {Record<string, string>} [env]
 * @property {boolean} [reuse]    false: always run it, also when it passed on the same files
 *
 * @typedef {object} ChecksConfig
 * @property {string} [base]      integration branch, default `develop`
 * @property {readonly CheckStep[]} steps
 * @property {readonly (readonly [RegExp, readonly string[]])[]} paths
 *   First match wins. Targets are step ids or waves. No match: every step runs.
 */

/** `verify` guards the merge into the integration branch, so an epic counts whole. */
export function checkBases(mode, base = 'develop') {
  const own = [`origin/${base}`, base];
  return mode === VERIFY ? own : [...own, 'origin/epic/*', 'epic/*'];
}

/** Mistakes in a config: a repeated id, a name that is no step, or a need listed later. */
export function configErrors({ steps, paths }) {
  const ids = steps.map((step) => step.id);
  const known = new Set([...ids, ...listWaves(steps)]);
  const missing = (name, where) => (known.has(name) ? [] : [`${where} names "${name}", which is no step or wave`]);
  return [
    ...ids.filter((id, at) => ids.indexOf(id) !== at).map((id) => `step "${id}" is listed twice`),
    ...steps.flatMap((step) => [...(step.needs ?? []), ...(step.within ? [step.within] : [])].flatMap((id) => missing(id, `step "${step.id}"`))),
    ...steps.flatMap((step, at) => (step.needs ?? []).filter((id) => ids.indexOf(id) >= at).map((id) => `step "${step.id}" needs "${id}", which must come before it`)),
    ...paths.flatMap(([pattern, targets]) => targets.flatMap((id) => missing(id, String(pattern)))),
  ];
}

/** Wave names in the order of the step list. */
export function listWaves(steps) {
  return [...new Set(steps.map((step) => step.wave).filter(Boolean))];
}

/**
 * The steps to run, ready for `runSteps`, and the ids left out.
 *
 * @param {ChecksConfig} config
 * @param {object} request
 * @param {'check:agent' | 'verify'} request.mode
 * @param {string[]} [request.files]     changed files, relative to the root
 * @param {string[]} [request.existing]  those still on disk
 * @param {string} [request.base]        `none` when no base branch was found
 * @param {boolean} [request.all]
 * @param {string[]} [request.waves]
 */
export function planChecks({ steps, paths }, { mode, files = [], existing = files, base = '', all = false, waves = [] }) {
  const targets = new Set();
  const unknown = [];
  for (const file of files) {
    const rule = paths.find(([pattern]) => pattern.test(file));
    if (rule) for (const target of rule[1]) targets.add(target);
    else unknown.push(file);
  }
  let every = '';
  if (all) every = 'all';
  else if (waves.length === 0) {
    if (base === 'none') every = 'no base branch found';
    else if (files.length === 0) every = 'no change found';
    else if (unknown.length > 0) every = `no rule for ${unknown.slice(0, 3).join(', ')}`;
  }
  const wanted = (step) => {
    if (waves.length > 0) return waves.includes(step.wave);
    return every !== '' || step.always === true || targets.has(step.id) || targets.has(step.wave);
  };

  const whole = new Set();
  const picked = [];
  for (const step of steps.filter(wanted)) {
    let command = step.command ?? `npm run --silent ${step.id}`;
    if (mode === CHECK && step.slow) {
      if (!step.related) continue;
      const related = every ? undefined : step.related(files, existing);
      if (related === null) continue;
      if (related === undefined) whole.add(step.id);
      else command = related;
    } else whole.add(step.id);
    picked.push({ ...step, command });
  }
  const kept = picked.filter((step) => !whole.has(step.within));
  // A slow step waits for every fast one, so a type error never costs a browser run.
  const fast = mode === VERIFY ? kept.filter((step) => !step.slow).map((step) => step.id) : [];
  const ready = kept.map(({ id, command, env, slow, wave, lane = slow ? 'heavy' : undefined, needs = [], reuse }) => ({
    label: id,
    wave,
    command,
    env,
    lane,
    needs: slow ? [...fast, ...needs] : needs,
    reuse,
    slow: slow === true,
  }));
  // The longest first, but in `verify` the slow ones last.
  const rank = (step) => (mode === VERIFY && step.slow ? 2 : step.lane ? 0 : 1);
  return {
    steps: ready.sort((a, b) => rank(a) - rank(b)),
    left: steps.filter((step) => !kept.some(({ id }) => id === step.id) && !whole.has(step.within)).map((step) => step.id),
    every,
  };
}

/**
 * A `related` function for a Vitest suite. `dir` is the folder of the package
 * (`apps/web/`, or '' for the root), `command` runs Vitest there. Only files under
 * `src` pick tests. A wide diff, a deleted source or a changed config file at
 * the root of the package runs the whole suite.
 */
export function vitestRelated({ dir = '', command, src = ['src/'], wide = 30 }) {
  return (files, existing) => {
    const inside = (list) => list.filter((file) => file.startsWith(dir)).map((file) => file.slice(dir.length));
    const mine = inside(files);
    const here = new Set(inside(existing));
    const sources = mine.filter((file) => CODE.test(file) && src.some((folder) => file.startsWith(folder)));
    const config = mine.some((file) => !file.includes('/') && (CODE.test(file) || file.endsWith('.json')));
    if (config || sources.length > wide || sources.some((file) => !here.has(file))) return undefined;
    if (sources.length === 0) return null;
    const how = sources.every((file) => SPEC.test(file)) ? 'run' : 'related --run --passWithNoTests';
    return `${command} ${how} ${sources.map(quoteArg).join(' ')} --reporter=minimal`;
  };
}

/** Flags, or the same words without dashes, because PowerShell drops `--`. */
export function parseCheckArgs(argv, waves = []) {
  const args = { all: false, dryRun: false, verbose: false, help: false, waves: [], error: '' };
  const words = argv.flatMap((arg) => arg.split(/[\s,=]+/)).filter(Boolean);
  for (let at = 0; at < words.length; at++) {
    const word = words[at].replace(/^--?/, '');
    if (word === 'all') args.all = true;
    else if (word === 'dry-run') args.dryRun = true;
    else if (word === 'verbose') args.verbose = true;
    else if (word === 'help' || word === 'h') args.help = true;
    else if (word === 'wave') {
      const from = args.waves.length;
      while (waves.includes(words[at + 1])) args.waves.push(words[++at]);
      if (args.waves.length === from) {
        const typo = words[at + 1] ? `unknown wave "${words[at + 1]}"; ` : '';
        args.error = `${typo}wave needs one or more of: ${waves.join(', ')}`;
      }
    } else args.error = `unknown argument "${words[at]}"`;
    if (args.error) break;
  }
  if (!args.error && args.all && args.waves.length > 0) args.error = 'use all or wave, not both';
  return args;
}

/** Run one gate from the command line, print the report and exit. */
export async function runChecks(config, { mode, argv = process.argv.slice(2), cwd = process.cwd() }) {
  const waves = listWaves(config.steps);
  const args = parseCheckArgs(argv, waves);
  if (args.help) finish(0, helpLines(mode, waves));
  const errors = args.error ? [args.error] : configErrors(config);
  if (errors.length > 0) finish(2, errors.map((error) => `${mode}: ${error}`));

  const asked = args.all || args.waves.length > 0;
  const { files, base } = asked ? { files: [], base: '' } : listRepoChanges(cwd, checkBases(mode, config.base));
  const existing = files.filter((file) => existsSync(join(cwd, file)));
  const { steps, left, every } = planChecks(config, { mode, files, existing, base, ...args });
  let scope = `${files.length} file(s) changed since ${base}${every ? `, every step: ${every}` : ''}`;
  if (args.all) scope = 'all';
  if (args.waves.length > 0) scope = `wave ${args.waves.join(', ')}`;
  if (args.dryRun) {
    const plan = steps.map((step) => `$ ${step.label}${step.wave ? ` (${step.wave})` : ''}: ${step.command}`);
    finish(0, [`${mode}: plan (${scope})`, ...plan, left.length > 0 ? `not run: ${left.join(', ')}` : '']);
  }
  if (steps.length === 0) finish(0, [`${mode}: skipped (${scope}; no step to run)`]);

  const log = openLog(cwd, mode);
  const show = (text) => args.verbose && process.stdout.write(text);
  const start = performance.now();
  const results = await runSteps(steps, {
    cwd,
    jobs: defaultJobs(),
    reuse: mode === VERIFY && !args.all,
    onStart: (step) => show(`==> ${step.label}\n`),
    onOutput: show,
    onEnd: (result, step) => {
      const state = resultState(result);
      show(`<== ${step.label}: ${state}\n`);
      log.add(`## ${step.label}: ${state}\n$ ${step.command}\n${result.text}\n`);
    },
  });
  const ms = performance.now() - start;
  if (process.env.GITHUB_ACTIONS === 'true') reportToGitHub(mode, scope, results, ms);
  const report = stepReport(mode, scope, results, ms);
  finish(report.code, [...report.lines, report.code === 0 ? '' : `\nfull log: ${log.path}`]);
}

function helpLines(mode, waves) {
  const what = mode === VERIFY ? 'the fast and slow steps this change can break' : 'the fast steps this change can break';
  return [
    `${mode} - ${what}; one line on a pass, errors only on a failure`,
    '',
    `  npm run ${mode}              run them`,
    `  npm run ${mode} dry-run      print the plan only`,
    `  npm run ${mode} all          every step, whatever changed`,
    ...(waves.length > 0 ? [`  npm run ${mode} wave a,b     only these groups: ${waves.join(', ')}`] : []),
    `  npm run ${mode} verbose      also print the output of each step`,
    '',
    'Dashes work too, after `--`: npm run verify -- --dry-run. VERIFY_JOBS sets how many steps run at once.',
  ];
}

export function defaultJobs(env = process.env, cpus = availableParallelism()) {
  const asked = Math.floor(Number(env.VERIFY_JOBS));
  return asked >= 1 ? asked : Math.max(1, Math.min(4, cpus));
}

function resultState({ ok, reused, skipped, ms }) {
  if (skipped) return 'not run';
  if (reused) return 'already passed';
  return `${ok ? 'ok' : 'fail'} in ${seconds(ms)}`;
}

/** The last run of each gate, written step by step so a stopped run leaves what it had. */
function openLog(cwd, mode) {
  const file = gitFile(cwd, `agent-kit-logs/${mode.replace(/\W/g, '-')}.log`);
  if (!file) return { path: 'none (not a git worktree)', add: () => {} };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '');
  return { path: relative(cwd, file).replaceAll('\\', '/'), add: (text) => appendFileSync(file, `${text}\n`) };
}

/** Names each failed step on the run page and adds a table to the job summary. */
function reportToGitHub(mode, scope, results, ms) {
  for (const { label } of results.filter((result) => !result.ok && !result.skipped)) {
    process.stdout.write(`::error title=${mode} step failed::${label} failed\n`);
  }
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  const rows = results.map((result) => `| \`${result.label}\` | ${resultState(result)} |`);
  const lines = [`### ${mode} ${scope} (${seconds(ms)})`, '', '| step | result |', '| :--- | :--- |', ...rows, ''];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}
