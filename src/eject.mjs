import { readLock, writeLock } from './sync.mjs';
import { skillOf } from './kit.mjs';

/**
 * Make a kit skill the repo's own: drop its files from the lock and record the
 * skill as ejected, so sync never touches that folder again. Files stay as they are.
 */
export function ejectSkill(repoRoot, skill) {
  const lock = readLock(repoRoot);
  const paths = Object.keys(lock.files).filter((path) => skillOf(path) === skill);
  if (paths.length === 0) {
    if (lock.ejected.includes(skill)) return { skill, files: 0, already: true };
    throw new Error(`'${skill}' was not installed by the kit (not in the lock)`);
  }
  for (const path of paths) delete lock.files[path];
  lock.ejected = [...new Set([...lock.ejected, skill])].sort();
  writeLock(repoRoot, lock);
  return { skill, files: paths.length, already: false };
}
