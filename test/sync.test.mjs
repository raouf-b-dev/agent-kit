import assert from 'node:assert/strict';
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { describeSync, readLock, syncRepo } from '../src/sync.mjs';
import { makeKit, makeRepo, read, skill, tempDir, writeTree } from './helpers.mjs';

const SKILL = '.agents/skills/write-tests/SKILL.md';

function kitV1() {
  return makeKit('0.1.0', { 'skills/core/write-tests/SKILL.md': skill('write-tests', 'v1\n') });
}

function bump(kitRoot, version, text) {
  writeTree(kitRoot, { 'package.json': JSON.stringify({ version }) });
  if (text !== undefined) writeTree(kitRoot, { 'skills/core/write-tests/SKILL.md': text });
}

test('in a selected pack, not in the lock, no folder of that name: adds it and records it in the lock', () => {
  const kit = kitV1();
  const repo = makeRepo(['core']);
  const plan = syncRepo(repo, { kitRoot: kit });
  assert.deepEqual(
    plan.actions.map((action) => action.type),
    ['add'],
  );
  assert.equal(read(repo, SKILL), skill('write-tests', 'v1\n'));
  const lock = readLock(repo);
  assert.equal(lock.version, '0.1.0');
  assert.deepEqual(lock.packs, ['core']);
  assert.equal(lock.files[SKILL].pack, 'core');
  assert.match(lock.files[SKILL].sha256, /^[0-9a-f]{64}$/);
});

test('same name already in the repo but not in the lock: skips it and reports a clash; the repo skill wins', () => {
  const kit = kitV1();
  const repo = makeRepo(['core'], { [SKILL]: 'repo own\n' });
  const plan = syncRepo(repo, { kitRoot: kit });
  assert.deepEqual(plan.actions, [{ type: 'clash', skill: 'write-tests' }]);
  assert.equal(read(repo, SKILL), 'repo own\n');
  assert.deepEqual(readLock(repo).files, {});
  assert.match(describeSync(plan).join('\n'), /clash: write-tests/);
});

test('in the lock, repo file still matches the lock hash: replaces it with the new version', () => {
  const kit = kitV1();
  const repo = makeRepo(['core']);
  syncRepo(repo, { kitRoot: kit });
  bump(kit, '0.2.0', skill('write-tests', 'v2\n'));
  const plan = syncRepo(repo, { kitRoot: kit });
  assert.deepEqual(
    plan.actions.map((action) => action.type),
    ['update'],
  );
  assert.equal(read(repo, SKILL), skill('write-tests', 'v2\n'));
  assert.equal(readLock(repo).version, '0.2.0');
});

test('in the lock, repo file was edited: keeps the edit and reports it', () => {
  const kit = kitV1();
  const repo = makeRepo(['core']);
  syncRepo(repo, { kitRoot: kit });
  const oldHash = readLock(repo).files[SKILL].sha256;
  writeFileSync(join(repo, SKILL), 'local edit\n');
  bump(kit, '0.2.0', skill('write-tests', 'v2\n'));
  const plan = syncRepo(repo, { kitRoot: kit });
  assert.deepEqual(
    plan.actions.map((action) => action.type),
    ['edited'],
  );
  assert.equal(read(repo, SKILL), 'local edit\n');
  assert.equal(readLock(repo).files[SKILL].sha256, oldHash, 'lock keeps the installed hash so the edit stays visible');
  assert.match(describeSync(plan).join('\n'), /kept edit: .*agent-kit eject write-tests/);
});

test('in the lock, removed from the kit, repo file unedited: deletes it', () => {
  const kit = kitV1();
  const repo = makeRepo(['core']);
  syncRepo(repo, { kitRoot: kit });
  const empty = makeKit('0.2.0', { 'skills/core/README.md': 'core pack\n' });
  const plan = syncRepo(repo, { kitRoot: empty });
  assert.deepEqual(
    plan.actions.map((action) => action.type),
    ['delete'],
  );
  assert.equal(read(repo, SKILL), null);
  assert.equal(existsSync(join(repo, '.agents/skills/write-tests')), false, 'the empty skill folder is pruned');
  assert.deepEqual(readLock(repo).files, {});
});

test('in the lock, removed from the kit, repo file edited: keeps it and ejects it', () => {
  const kit = kitV1();
  const repo = makeRepo(['core']);
  syncRepo(repo, { kitRoot: kit });
  writeFileSync(join(repo, SKILL), 'local edit\n');
  const empty = makeKit('0.2.0', { 'skills/core/README.md': 'core pack\n' });
  const plan = syncRepo(repo, { kitRoot: empty });
  assert.deepEqual(
    plan.actions.map((action) => action.type),
    ['eject'],
  );
  assert.equal(read(repo, SKILL), 'local edit\n');
  const lock = readLock(repo);
  assert.deepEqual(lock.files, {});
  assert.deepEqual(lock.ejected, ['write-tests']);
});

test('not in the lock: never touched', () => {
  const kit = kitV1();
  const repo = makeRepo(['core'], { '.agents/skills/repo-only/SKILL.md': 'mine\n' });
  syncRepo(repo, { kitRoot: kit });
  const empty = makeKit('0.2.0', { 'skills/core/README.md': 'core pack\n' });
  syncRepo(repo, { kitRoot: empty });
  assert.equal(read(repo, '.agents/skills/repo-only/SKILL.md'), 'mine\n');
});

test('a run with nothing to change prints one line and writes nothing', () => {
  const kit = kitV1();
  const repo = makeRepo(['core']);
  syncRepo(repo, { kitRoot: kit });
  const lockBefore = read(repo, '.agents/agent-kit.lock.json');
  const plan = syncRepo(repo, { kitRoot: kit });
  assert.equal(plan.changed, false);
  const lines = describeSync(plan);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^agent-kit sync: up to date \(v0\.1\.0; packs: core; 1 file\(s\)\)$/);
  assert.equal(read(repo, '.agents/agent-kit.lock.json'), lockBefore);
});

test('an edit that already matches the new kit text is taken as up to date', () => {
  const kit = kitV1();
  const repo = makeRepo(['core']);
  syncRepo(repo, { kitRoot: kit });
  writeFileSync(join(repo, SKILL), skill('write-tests', 'v2\n'));
  bump(kit, '0.2.0', skill('write-tests', 'v2\n'));
  const plan = syncRepo(repo, { kitRoot: kit });
  assert.deepEqual(plan.actions, []);
  assert.equal(syncRepo(repo, { kitRoot: kit }).changed, false);
});

test('CRLF line endings in the repo do not count as an edit', () => {
  const kit = kitV1();
  const repo = makeRepo(['core']);
  syncRepo(repo, { kitRoot: kit });
  writeFileSync(join(repo, SKILL), skill('write-tests', 'v1\n').replaceAll('\n', '\r\n'));
  bump(kit, '0.2.0', skill('write-tests', 'v2\n'));
  const plan = syncRepo(repo, { kitRoot: kit });
  assert.deepEqual(
    plan.actions.map((action) => action.type),
    ['update'],
  );
});

test('a kit file deleted from the repo is restored', () => {
  const kit = kitV1();
  const repo = makeRepo(['core']);
  syncRepo(repo, { kitRoot: kit });
  unlinkSync(join(repo, SKILL));
  const plan = syncRepo(repo, { kitRoot: kit });
  assert.deepEqual(
    plan.actions.map((action) => action.type),
    ['restore'],
  );
  assert.equal(read(repo, SKILL), skill('write-tests', 'v1\n'));
});

test('dry-run reports the plan and writes nothing', () => {
  const kit = kitV1();
  const repo = makeRepo(['core']);
  const plan = syncRepo(repo, { kitRoot: kit, dryRun: true });
  assert.equal(plan.changed, true);
  assert.equal(read(repo, SKILL), null);
  assert.equal(read(repo, '.agents/agent-kit.lock.json'), null);
  assert.match(describeSync(plan, { dryRun: true }).join('\n'), /dry-run[\s\S]*added: [\s\S]*nothing written/);
});

test('an unknown pack fails with the list of available packs', () => {
  const kit = kitV1();
  const repo = makeRepo(['nope']);
  assert.throws(() => syncRepo(repo, { kitRoot: kit }), /unknown pack: nope \(available: core\)/);
});

test('a missing config fails with how to create it', () => {
  const kit = kitV1();
  const repo = tempDir();
  assert.throws(() => syncRepo(repo, { kitRoot: kit }), /missing \.agents\/agent-kit\.json/);
});

test('loose files in a pack folder are not installed', () => {
  const kit = makeKit('0.1.0', { 'skills/core/README.md': 'about the pack\n' });
  const repo = makeRepo(['core']);
  const plan = syncRepo(repo, { kitRoot: kit });
  assert.deepEqual(plan.actions, []);
  assert.deepEqual(readLock(repo).files, {});
  assert.equal(readLock(repo).version, '0.1.0');
});

test('dropping a pack from the config removes its unedited files', () => {
  const kit = makeKit('0.1.0', {
    'skills/core/write-tests/SKILL.md': skill('write-tests'),
    'skills/extra/add-module/SKILL.md': skill('add-module'),
  });
  const repo = makeRepo(['core', 'extra']);
  syncRepo(repo, { kitRoot: kit });
  assert.ok(read(repo, '.agents/skills/add-module/SKILL.md'));
  writeTree(repo, { '.agents/agent-kit.json': JSON.stringify({ packs: ['core'] }) });
  syncRepo(repo, { kitRoot: kit });
  assert.equal(read(repo, '.agents/skills/add-module/SKILL.md'), null);
  assert.ok(read(repo, SKILL));
});
