import { existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { KIT_ROOT, SKILLS_DIR, collectKitFiles, hashText, kitVersion, normalizeText, skillOf } from './kit.mjs';

export const CONFIG_PATH = '.agents/agent-kit.json';
export const LOCK_PATH = '.agents/agent-kit.lock.json';

export function readConfig(repoRoot) {
  const file = join(repoRoot, CONFIG_PATH);
  if (!existsSync(file)) {
    throw new Error(`missing ${CONFIG_PATH}; create it with {"packs": ["core"]}`);
  }
  const config = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(config.packs) || config.packs.some((pack) => typeof pack !== 'string')) {
    throw new Error(`${CONFIG_PATH}: "packs" must be a list of pack names`);
  }
  return { packs: [...new Set(config.packs)] };
}

export function readLock(repoRoot) {
  const file = join(repoRoot, LOCK_PATH);
  if (!existsSync(file)) return { version: null, packs: [], files: {}, ejected: [] };
  const lock = JSON.parse(readFileSync(file, 'utf8'));
  return {
    version: lock.version ?? null,
    packs: Array.isArray(lock.packs) ? lock.packs : [],
    files: lock.files && typeof lock.files === 'object' ? lock.files : {},
    ejected: Array.isArray(lock.ejected) ? lock.ejected : [],
  };
}

export function writeLock(repoRoot, lock) {
  const out = { version: lock.version, packs: lock.packs, files: lock.files };
  if (lock.ejected.length > 0) out.ejected = lock.ejected;
  const file = join(repoRoot, LOCK_PATH);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
}

/** Read access to a repo checkout, as the planner needs it. */
export function repoReader(repoRoot) {
  return {
    read(repoPath) {
      const file = join(repoRoot, repoPath);
      return existsSync(file) ? normalizeText(readFileSync(file, 'utf8')) : null;
    },
    skillExists(skill) {
      return existsSync(join(repoRoot, SKILLS_DIR, skill));
    },
  };
}

/**
 * Three-way sync plan. For each file it compares the kit's new text, the hash
 * recorded in the lock, and the file in the repo:
 *
 * - in a selected pack, not in the lock, no folder of that name: add
 * - same skill name already in the repo but not in the lock: skip, report a clash
 * - in the lock, repo file matches the lock hash: replace with the new text
 * - in the lock, repo file edited: keep the edit and report it
 * - in the lock, gone from the kit, repo file unedited: delete
 * - in the lock, gone from the kit, repo file edited: keep it and eject the skill
 * - not in the lock: never touched
 *
 * Pure: takes the kit files, the old lock and a repo reader; returns actions
 * and the next lock. Nothing is written here.
 */
export function planSync({ kitFiles, lock, repo, version, packs }) {
  /** @type {Array<{ type: string, path?: string, skill: string, text?: string }>} */
  const actions = [];
  const files = {};
  const ejected = new Set(lock.ejected);
  const lockedSkills = new Set(Object.keys(lock.files).map(skillOf));
  const clashed = new Set();

  for (const [path, file] of kitFiles) {
    const entry = lock.files[path];
    const newHash = hashText(file.text);
    const current = repo.read(path);

    if (!entry) {
      if (ejected.has(file.skill)) continue;
      if (!lockedSkills.has(file.skill) && repo.skillExists(file.skill)) {
        if (!clashed.has(file.skill)) actions.push({ type: 'clash', skill: file.skill });
        clashed.add(file.skill);
        continue;
      }
      if (current !== null) {
        actions.push({ type: 'clash', path, skill: file.skill });
        continue;
      }
      actions.push({ type: 'add', path, skill: file.skill, text: file.text });
      files[path] = { pack: file.pack, sha256: newHash };
      continue;
    }

    if (current === null) {
      actions.push({ type: 'restore', path, skill: file.skill, text: file.text });
      files[path] = { pack: file.pack, sha256: newHash };
      continue;
    }

    const currentHash = hashText(current);
    if (currentHash === entry.sha256) {
      if (currentHash !== newHash) actions.push({ type: 'update', path, skill: file.skill, text: file.text });
      files[path] = { pack: file.pack, sha256: newHash };
      continue;
    }
    if (currentHash === newHash) {
      files[path] = { pack: file.pack, sha256: newHash };
      continue;
    }
    actions.push({ type: 'edited', path, skill: file.skill });
    files[path] = { pack: file.pack, sha256: entry.sha256 };
  }

  for (const [path, entry] of Object.entries(lock.files)) {
    if (kitFiles.has(path)) continue;
    const skill = skillOf(path);
    const current = repo.read(path);
    if (current === null) {
      actions.push({ type: 'forget', path, skill });
    } else if (hashText(current) === entry.sha256) {
      actions.push({ type: 'delete', path, skill });
    } else {
      actions.push({ type: 'eject', path, skill });
      ejected.add(skill);
    }
  }

  const next = {
    version,
    packs: [...packs],
    files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))),
    ejected: [...ejected].sort(),
  };
  const changed =
    actions.some((action) => WRITES.has(action.type)) || JSON.stringify(stableLock(lock)) !== JSON.stringify(next);
  return { actions, lock: next, changed };
}

const WRITES = new Set(['add', 'update', 'restore', 'delete', 'eject', 'forget']);

function stableLock(lock) {
  return {
    version: lock.version,
    packs: [...lock.packs],
    files: Object.fromEntries(Object.entries(lock.files).sort(([a], [b]) => a.localeCompare(b))),
    ejected: [...lock.ejected].sort(),
  };
}

export function applySync(repoRoot, plan) {
  for (const action of plan.actions) {
    const file = action.path ? join(repoRoot, action.path) : null;
    if (action.type === 'add' || action.type === 'update' || action.type === 'restore') {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, action.text);
    } else if (action.type === 'delete') {
      unlinkSync(file);
      pruneEmptyDirs(repoRoot, dirname(file));
    }
  }
  writeLock(repoRoot, plan.lock);
}

function pruneEmptyDirs(repoRoot, dir) {
  const stop = join(repoRoot, SKILLS_DIR);
  let current = dir;
  while (current.startsWith(stop) && current !== stop && readdirSync(current).length === 0) {
    rmdirSync(current);
    current = dirname(current);
  }
}

export function syncRepo(repoRoot, { kitRoot = KIT_ROOT, dryRun = false } = {}) {
  const config = readConfig(repoRoot);
  const lock = readLock(repoRoot);
  const version = kitVersion(kitRoot);
  const kitFiles = collectKitFiles(config.packs, kitRoot);
  const plan = planSync({ kitFiles, lock, repo: repoReader(repoRoot), version, packs: config.packs });
  if (!dryRun && plan.changed) applySync(repoRoot, plan);
  return plan;
}

export function describeSync(plan, { dryRun = false } = {}) {
  const fileCount = Object.keys(plan.lock.files).length;
  const edited = plan.actions.filter((action) => action.type === 'edited');
  const clashes = plan.actions.filter((action) => action.type === 'clash');
  const head = `v${plan.lock.version}; packs: ${plan.lock.packs.join(', ') || 'none'}; ${fileCount} file(s)`;

  if (!plan.changed) {
    const notes = [];
    if (edited.length > 0) notes.push(`${edited.length} edited`);
    if (clashes.length > 0) notes.push(`${clashes.length} clash`);
    return [`agent-kit sync: up to date (${head}${notes.length ? `; ${notes.join(', ')}` : ''})`];
  }

  const lines = [`agent-kit sync: ${dryRun ? 'dry-run' : 'changed'} (${head})`];
  for (const action of plan.actions) {
    if (action.type === 'add') lines.push(`added: ${action.path}`);
    else if (action.type === 'update') lines.push(`updated: ${action.path}`);
    else if (action.type === 'restore') lines.push(`restored: ${action.path}`);
    else if (action.type === 'delete') lines.push(`deleted: ${action.path}`);
    else if (action.type === 'forget') lines.push(`forgot: ${action.path} (already gone)`);
    else if (action.type === 'eject') lines.push(`ejected: ${action.skill} (${action.path} was edited and left the kit)`);
    else if (action.type === 'edited') {
      lines.push(`kept edit: ${action.path} (revert it to take updates, or run: agent-kit eject ${action.skill})`);
    } else if (action.type === 'clash') {
      lines.push(
        action.path
          ? `clash: ${action.path} exists and is not from the kit; kept`
          : `clash: ${action.skill} (the repo has its own skill of that name; kept)`,
      );
    }
  }
  lines.push(dryRun ? 'nothing written' : `lock: ${LOCK_PATH}; review and commit the changes`);
  return lines;
}
