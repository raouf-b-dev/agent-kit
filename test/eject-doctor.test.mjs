import assert from 'node:assert/strict';
import { unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runDoctor, verifySectionNamesCheckAgent } from '../src/doctor.mjs';
import { ejectSkill } from '../src/eject.mjs';
import { readLock, syncRepo } from '../src/sync.mjs';
import { makeKit, makeRepo, read, skill, writeTree } from './helpers.mjs';

const SKILL = '.agents/skills/write-tests/SKILL.md';
const AGENTS_OK = '# Repo\n\n## Verify\n\nRun `npm run check:agent` before every push.\n\n## Other\n';
const PKG_OK = JSON.stringify({ scripts: { 'check:agent': 'node scripts/agent-check.mjs' } });

function setup(files = {}) {
  const kit = makeKit('0.1.0', { 'skills/core/write-tests/SKILL.md': skill('write-tests', 'v1\n') });
  const repo = makeRepo(['core'], { 'AGENTS.md': AGENTS_OK, 'package.json': PKG_OK, ...files });
  syncRepo(repo, { kitRoot: kit });
  return { kit, repo };
}

test('eject removes the skill from the lock, records it, and leaves the files', () => {
  const { kit, repo } = setup();
  const result = ejectSkill(repo, 'write-tests');
  assert.deepEqual(result, { skill: 'write-tests', files: 1, already: false });
  const lock = readLock(repo);
  assert.deepEqual(lock.files, {});
  assert.deepEqual(lock.ejected, ['write-tests']);
  assert.ok(read(repo, SKILL));

  writeTree(kit, { 'package.json': JSON.stringify({ version: '0.1.0' }) });
  writeTree(kit, { 'skills/core/write-tests/SKILL.md': skill('write-tests', 'v2\n') });
  writeFileSync(join(repo, SKILL), 'now mine\n');
  const plan = syncRepo(repo, { kitRoot: kit });
  assert.deepEqual(plan.actions, [], 'sync is quiet about an ejected skill');
  assert.equal(read(repo, SKILL), 'now mine\n');
});

test('eject twice says it is already ejected', () => {
  const { repo } = setup();
  ejectSkill(repo, 'write-tests');
  assert.deepEqual(ejectSkill(repo, 'write-tests'), { skill: 'write-tests', files: 0, already: true });
});

test('eject of a skill the kit did not install fails', () => {
  const { repo } = setup();
  assert.throws(() => ejectSkill(repo, 'repo-only'), /not installed by the kit/);
});

test('doctor passes with one line when the contract holds', () => {
  const { kit, repo } = setup();
  const result = runDoctor(repo, { kitRoot: kit });
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines, ['agent-kit doctor: ok (v0.1.0; packs: core; 1 file(s), 0 edited)']);
});

test('doctor lists edited files without failing', () => {
  const { kit, repo } = setup();
  writeFileSync(join(repo, SKILL), 'local edit\n');
  const result = runDoctor(repo, { kitRoot: kit });
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines.slice(1), [`edited: ${SKILL}`]);
});

test('doctor fails when package.json has no check:agent script', () => {
  const { kit, repo } = setup({ 'package.json': JSON.stringify({ scripts: { test: 'x' } }) });
  const result = runDoctor(repo, { kitRoot: kit });
  assert.equal(result.ok, false);
  assert.match(result.lines.join('\n'), /no "check:agent" script/);
});

test('doctor does not ask a repo without package.json for a check:agent script', () => {
  const { kit, repo } = setup();
  unlinkSync(join(repo, 'package.json'));
  assert.equal(runDoctor(repo, { kitRoot: kit }).ok, true);
});

test('doctor fails when AGENTS.md has no Verify section naming check:agent', () => {
  const { kit, repo } = setup({ 'AGENTS.md': '# Repo\n\n## Verify\n\nRun npm run verify.\n\n## Notes\n\ncheck:agent\n' });
  const result = runDoctor(repo, { kitRoot: kit });
  assert.equal(result.ok, false);
  assert.match(result.lines.join('\n'), /"## Verify" section/);
});

test('doctor fails when AGENTS.md is missing', () => {
  const { kit, repo } = setup();
  unlinkSync(join(repo, 'AGENTS.md'));
  assert.match(runDoctor(repo, { kitRoot: kit }).lines.join('\n'), /missing AGENTS\.md/);
});

test('doctor fails when a file in the lock is missing', () => {
  const { kit, repo } = setup();
  unlinkSync(join(repo, SKILL));
  const result = runDoctor(repo, { kitRoot: kit });
  assert.equal(result.ok, false);
  assert.match(result.lines.join('\n'), /missing kit file: \.agents\/skills\/write-tests\/SKILL\.md/);
});

test('doctor fails when the lock is missing or from another kit version', () => {
  const kit = makeKit('0.1.0', {});
  const repo = makeRepo(['core'], { 'AGENTS.md': AGENTS_OK, 'package.json': PKG_OK });
  writeTree(kit, { 'skills/core/README.md': 'core\n' });
  assert.match(runDoctor(repo, { kitRoot: kit }).lines.join('\n'), /missing \.agents\/agent-kit\.lock\.json/);

  syncRepo(repo, { kitRoot: kit });
  writeTree(kit, { 'package.json': JSON.stringify({ version: '0.2.0' }) });
  assert.match(runDoctor(repo, { kitRoot: kit }).lines.join('\n'), /from v0\.1\.0, the installed kit is v0\.2\.0/);
});

test('doctor fails on an unknown pack in the config', () => {
  const { kit, repo } = setup();
  writeTree(repo, { '.agents/agent-kit.json': JSON.stringify({ packs: ['core', 'nope'] }) });
  assert.match(runDoctor(repo, { kitRoot: kit }).lines.join('\n'), /unknown pack nope/);
});

test('the Verify section ends at the next heading of level one or two', () => {
  assert.equal(verifySectionNamesCheckAgent('## Verify\n\n### Gate\n\n`check:agent`\n'), true);
  assert.equal(verifySectionNamesCheckAgent('## Verify\n\nnothing\n\n## Next\n\ncheck:agent\n'), false);
  assert.equal(verifySectionNamesCheckAgent('## Checks\n\ncheck:agent\n'), false);
});
