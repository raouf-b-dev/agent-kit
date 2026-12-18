import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KIT_ROOT, hashText, kitVersion, listPacks, normalizeText } from './kit.mjs';
import { CONFIG_PATH, LOCK_PATH, readConfig, readLock } from './sync.mjs';

/**
 * The kit contract as a check. Fails when:
 * - the config is missing, unreadable or names an unknown pack
 * - the lock is missing, or was written by another kit version
 * - package.json exists without a check:agent script
 * - AGENTS.md has no "## Verify" section that names check:agent
 * - a file recorded in the lock is missing
 * Edited files are listed, not failed.
 */
export function runDoctor(repoRoot, { kitRoot = KIT_ROOT } = {}) {
  const problems = [];
  const version = kitVersion(kitRoot);

  let config = null;
  try {
    config = readConfig(repoRoot);
    const known = new Set(listPacks(kitRoot));
    const unknown = config.packs.filter((pack) => !known.has(pack));
    if (unknown.length > 0) problems.push(`${CONFIG_PATH}: unknown pack ${unknown.join(', ')}`);
  } catch (error) {
    problems.push(error.message);
  }

  const lockExists = existsSync(join(repoRoot, LOCK_PATH));
  const lock = readLock(repoRoot);
  if (!lockExists) {
    problems.push(`missing ${LOCK_PATH}; run: agent-kit sync`);
  } else if (lock.version !== version) {
    problems.push(`${LOCK_PATH} is from v${lock.version}, the installed kit is v${version}; run: agent-kit sync`);
  }

  const packageFile = join(repoRoot, 'package.json');
  if (existsSync(packageFile)) {
    const pkg = JSON.parse(readFileSync(packageFile, 'utf8'));
    if (!pkg.scripts || typeof pkg.scripts['check:agent'] !== 'string') {
      problems.push('package.json has no "check:agent" script');
    }
  }

  const agentsFile = join(repoRoot, 'AGENTS.md');
  if (!existsSync(agentsFile)) {
    problems.push('missing AGENTS.md');
  } else if (!verifySectionNamesCheckAgent(readFileSync(agentsFile, 'utf8'))) {
    problems.push('AGENTS.md has no "## Verify" section that names check:agent as the gate before a push');
  }

  const missing = [];
  const edited = [];
  for (const [path, entry] of Object.entries(lock.files)) {
    const file = join(repoRoot, path);
    if (!existsSync(file)) missing.push(path);
    else if (hashText(normalizeText(readFileSync(file, 'utf8'))) !== entry.sha256) edited.push(path);
  }
  for (const path of missing) problems.push(`missing kit file: ${path}; run: agent-kit sync`);

  const packs = config ? config.packs.join(', ') || 'none' : 'unknown';
  const summary = `v${version}; packs: ${packs}; ${Object.keys(lock.files).length} file(s), ${edited.length} edited`;
  const editedLines = edited.map((path) => `edited: ${path}`);
  if (problems.length === 0) {
    return { ok: true, lines: [`agent-kit doctor: ok (${summary})`, ...editedLines] };
  }
  return {
    ok: false,
    lines: ['agent-kit doctor: fail', ...problems.map((problem) => `- ${problem}`), ...editedLines],
  };
}

export function verifySectionNamesCheckAgent(markdown) {
  const lines = normalizeText(markdown).split('\n');
  const start = lines.findIndex((line) => /^##\s+Verify\b/i.test(line));
  if (start < 0) return false;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,2}\s/.test(line));
  const body = (end < 0 ? rest : rest.slice(0, end)).join('\n');
  return /check:agent/.test(body);
}
