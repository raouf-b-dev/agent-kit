import { spawnSync } from 'node:child_process';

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

/**
 * The part of a failed command's output worth reading: from the first line
 * that looks like an error, capped at `max` lines. Without such a line, the
 * last 80 lines.
 */
export function failureExcerpt(text, max = 120) {
  const lines = String(text || '')
    .replaceAll('\r\n', '\n')
    .split('\n');
  const start = lines.findIndex((line) => FAIL_LINE.test(line));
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
 * changed on this branch since the first base in `baseNames` that exists.
 */
export function listRepoChanges(cwd, baseNames) {
  const worktree = combineChanges(
    parseNameList(gitText(['diff', '--name-only', '--relative'], cwd)),
    parseNameList(gitText(['diff', '--name-only', '--cached', '--relative'], cwd)),
    parseNameList(gitText(['ls-files', '--others', '--exclude-standard'], cwd)),
  );
  let base = 'none';
  for (const name of baseNames) {
    const verified = spawnSync('git', ['rev-parse', '--verify', '--quiet', name], { cwd, encoding: 'utf8' });
    if (verified.status !== 0) continue;
    const mergeBase = spawnSync('git', ['merge-base', 'HEAD', name], { cwd, encoding: 'utf8' });
    if (mergeBase.status !== 0) continue;
    base = name;
    break;
  }
  const branch =
    base === 'none' ? [] : parseNameList(gitText(['diff', '--name-only', '--relative', `${base}...HEAD`], cwd));
  return { files: combineChanges(worktree, branch), base, worktree: worktree.length, branch: branch.length };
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
