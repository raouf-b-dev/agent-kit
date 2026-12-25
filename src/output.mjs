import { spawnSync } from 'node:child_process';

// The heading a test runner prints above its failures (Vitest, node:test, Jest).
// Logs of passing tests can hold error lines too, so this heading wins over them.
const FAIL_HEADING = /Failed (Tests|Suites) \d+|^\W*failing tests:|Summary of all failing tests/;
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

// Also ESLint rows (`12:5  error  ...`), Prettier `[warn]` lines and the heavy X
// (\u2716) that ESLint and other tools print on failure. Source stays ASCII.
const FAIL_LINE = new RegExp(
  [
    'FAIL |^FAIL|AssertionError|error TS\\d+|Error:|not ok|ELIFECYCLE|SyntaxError|TypeError|ReferenceError|Expected:|Received:',
    '^\\s*\\d+:\\d+\\s+error\\b',
    '\\[warn\\]|Code style issues',
    '\\u2716',
  ].join('|'),
  'i',
);

// ESLint prints the file once, above its rows (`12:5  error  ...`).
const LINT_ROW = /^\s*\d+:\d+\s+(error|warning)\b/;

/**
 * The part of a failed command's output worth reading: from the test runner's
 * list of failures, or else from the first line that looks like an error,
 * capped at `max` lines. An ESLint error keeps the file name above it. Without
 * an error line, the last 80 lines.
 */
export function failureExcerpt(text, max = 120) {
  const lines = String(text || '')
    .replaceAll('\r\n', '\n')
    .replace(ANSI, '')
    .split('\n');
  const heading = lines.findIndex((line) => FAIL_HEADING.test(line));
  let start = heading >= 0 ? heading : lines.findIndex((line) => FAIL_LINE.test(line));
  while (start > 0 && LINT_ROW.test(lines[start])) start -= 1;
  const slice = start >= 0 ? lines.slice(start) : lines.slice(-80);
  const body = slice.slice(0, max).join('\n').trim();
  const extra = slice.length > max ? `\n... ${slice.length - max} more lines` : '';
  return `${body}${extra}`.trim();
}

/** Run a shell command and keep its output instead of printing it. */
export function runQuiet(command, cwd = process.cwd()) {
  const result = spawnSync(command, {
    cwd,
    encoding: 'utf8',
    shell: true,
    maxBuffer: 32 * 1024 * 1024,
    env: process.env,
    windowsHide: true,
  });
  if (result.error) return { ok: false, text: result.error.message };
  return { ok: result.status === 0, text: `${result.stdout || ''}${result.stderr || ''}` };
}

export function quoteArg(file) {
  return `"${String(file).replaceAll('"', '')}"`;
}

/** Unique, trimmed, forward-slash paths from newline-separated text. */
export function parseNameList(text) {
  return [
    ...new Set(
      String(text || '')
        .split(/\r?\n/)
        .map((file) => file.trim().replaceAll('\\', '/'))
        .filter(Boolean),
    ),
  ];
}

export function combineChanges(...lists) {
  return [...new Set(lists.flat())];
}

/**
 * Files changed in the worktree (unstaged, staged, untracked) plus files
 * changed on this branch since its base (see `findBase`).
 */
export function listRepoChanges(cwd, baseNames) {
  const worktree = combineChanges(
    parseNameList(gitText(['diff', '--name-only', '--relative'], cwd)),
    parseNameList(gitText(['diff', '--name-only', '--cached', '--relative'], cwd)),
    parseNameList(gitText(['ls-files', '--others', '--exclude-standard'], cwd)),
  );
  const base = findBase(cwd, baseNames);
  const branch =
    base === 'none' ? [] : parseNameList(gitText(['diff', '--name-only', '--relative', `${base}...HEAD`], cwd));
  return { files: combineChanges(worktree, branch), base, worktree: worktree.length, branch: branch.length };
}

/**
 * The branch this one was cut from. Candidates are the first plain name in
 * `baseNames` that exists, and every branch matching a name with `*`
 * (`origin/epic/*`), except the current branch itself. The candidate with the
 * fewest commits missing from it wins; on a tie, the plain name.
 */
export function findBase(cwd, baseNames) {
  const current = gitText(['branch', '--show-current'], cwd).trim();
  const own = current ? [current, `origin/${current}`] : [];
  const plain = baseNames.filter((name) => !name.includes('*')).find((name) => commitsSince(cwd, name) !== null);
  const patterns = baseNames.filter((name) => name.includes('*'));
  const refs = patterns.flatMap((name) => [`refs/heads/${name}`, `refs/remotes/${name}`]);
  const matches = refs.length
    ? parseNameList(gitText(['for-each-ref', '--format=%(refname:short)', ...refs], cwd))
    : [];
  let best = { name: 'none', ahead: Infinity };
  for (const name of [plain, ...matches.filter((match) => !own.includes(match))]) {
    const ahead = name ? commitsSince(cwd, name) : null;
    if (ahead !== null && ahead < best.ahead) best = { name, ahead };
  }
  return best.name;
}

/** Commits on HEAD that `name` does not have; null without a common commit. */
function commitsSince(cwd, name) {
  if (!gitText(['merge-base', 'HEAD', name], cwd).trim()) return null;
  return Number(gitText(['rev-list', '--count', `${name}..HEAD`], cwd));
}

/** Print lines (stdout on success, stderr on failure) and exit. */
export function finish(code, lines) {
  const text = `${lines.filter(Boolean).join('\n')}\n`;
  if (code === 0) process.stdout.write(text);
  else process.stderr.write(text);
  process.exit(code);
}

function gitText(args, cwd) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return result.status === 0 ? result.stdout || '' : '';
}
