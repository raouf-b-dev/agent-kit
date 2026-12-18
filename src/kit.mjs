import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KIT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SKILLS_DIR = '.agents/skills';

export function kitVersion(kitRoot = KIT_ROOT) {
  return JSON.parse(readFileSync(join(kitRoot, 'package.json'), 'utf8')).version;
}

export function normalizeText(text) {
  return String(text).replaceAll('\r\n', '\n');
}

export function hashText(text) {
  return createHash('sha256').update(normalizeText(text), 'utf8').digest('hex');
}

export function skillOf(repoPath) {
  const rest = repoPath.startsWith(`${SKILLS_DIR}/`) ? repoPath.slice(SKILLS_DIR.length + 1) : repoPath;
  return rest.split('/')[0];
}

export function listPacks(kitRoot = KIT_ROOT) {
  const dir = join(kitRoot, 'skills');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => statSync(join(dir, name)).isDirectory())
    .sort();
}

/**
 * Every file of every skill in the selected packs, keyed by its path in a repo.
 * A skill is a folder directly under skills/<pack>/. Loose files in a pack
 * folder (such as a README) are not installed.
 */
export function collectKitFiles(packs, kitRoot = KIT_ROOT) {
  const known = new Set(listPacks(kitRoot));
  const unknown = packs.filter((pack) => !known.has(pack));
  if (unknown.length > 0) {
    throw new Error(`unknown pack: ${unknown.join(', ')} (available: ${[...known].join(', ') || 'none'})`);
  }
  /** @type {Map<string, { pack: string, skill: string, text: string }>} */
  const files = new Map();
  const owner = new Map();
  for (const pack of packs) {
    const packDir = join(kitRoot, 'skills', pack);
    for (const skill of readdirSync(packDir).sort()) {
      const skillDir = join(packDir, skill);
      if (!statSync(skillDir).isDirectory()) continue;
      if (owner.has(skill)) {
        throw new Error(`skill '${skill}' is in both packs '${owner.get(skill)}' and '${pack}'`);
      }
      owner.set(skill, pack);
      for (const file of walk(skillDir)) {
        const rel = relative(skillDir, file).split('\\').join('/');
        files.set(`${SKILLS_DIR}/${skill}/${rel}`, {
          pack,
          skill,
          text: normalizeText(readFileSync(file, 'utf8')),
        });
      }
    }
  }
  return files;
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}
