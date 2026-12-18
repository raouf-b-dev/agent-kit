import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkRepo, parseFrontmatter } from '../scripts/check-skills.mjs';
import { skill, tempDir, writeTree } from './helpers.mjs';

function repo(files) {
  return writeTree(tempDir('agent-kit-check-'), files);
}

test('a well-formed skill with working links passes', () => {
  const root = repo({
    'skills/core/write-tests/SKILL.md': `${skill('write-tests')}See [notes](notes.md) and [web](https://example.com).\n`,
    'skills/core/write-tests/notes.md': 'Notes.\n',
    'skills/core/README.md': 'The core pack.\n',
  });
  assert.deepEqual(checkRepo(root), []);
});

test('flags a skill folder without SKILL.md', () => {
  const root = repo({ 'skills/core/empty/notes.md': 'x\n' });
  assert.deepEqual(checkRepo(root), ['skills/core/empty: missing SKILL.md']);
});

test('flags a name that does not match the folder and a missing description', () => {
  const root = repo({ 'skills/core/write-tests/SKILL.md': '---\nname: other\n---\n' });
  const errors = checkRepo(root);
  assert.ok(errors.some((error) => /name must be 'write-tests'/.test(error)));
  assert.ok(errors.some((error) => /missing description/.test(error)));
});

test('flags missing frontmatter', () => {
  const root = repo({ 'skills/core/write-tests/SKILL.md': '# No frontmatter\n' });
  assert.deepEqual(checkRepo(root), ['skills/core/write-tests/SKILL.md: missing frontmatter (--- name/description ---)']);
});

test('flags a broken relative link but ignores links inside code fences', () => {
  const root = repo({ 'README.md': 'See [gone](docs/gone.md).\n\n```md\n[fenced](nope.md)\n```\n' });
  assert.deepEqual(checkRepo(root), ['README.md: broken link docs/gone.md']);
});

test('flags non-ASCII characters with file and line', () => {
  const root = repo({ 'README.md': 'ok\nnot ok \u2014 dash\n' });
  assert.deepEqual(checkRepo(root), ['README.md:2: non-ASCII character']);
});

test('parseFrontmatter reads quoted values and tolerates CRLF', () => {
  assert.deepEqual(parseFrontmatter('---\r\nname: "a"\r\ndescription: b c\r\n---\r\n'), { name: 'a', description: 'b c' });
  assert.equal(parseFrontmatter('no frontmatter'), null);
});
