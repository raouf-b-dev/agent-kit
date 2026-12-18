import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after } from 'node:test';

const roots = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

export function tempDir(prefix = 'agent-kit-') {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

export function writeTree(root, files) {
  for (const [path, text] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

/** A fake kit: package.json with a version plus skills/<pack>/<skill>/... files. */
export function makeKit(version, files) {
  const root = tempDir('agent-kit-kit-');
  writeTree(root, { 'package.json': JSON.stringify({ version }), ...files });
  mkdirSync(join(root, 'skills'), { recursive: true });
  return root;
}

export function makeRepo(packs, files = {}) {
  const root = tempDir('agent-kit-repo-');
  writeTree(root, { '.agents/agent-kit.json': JSON.stringify({ packs }), ...files });
  return root;
}

export function read(root, path) {
  const file = join(root, path);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

export function skill(name, body = 'Body.\n') {
  return `---\nname: ${name}\ndescription: Use when testing ${name}.\n---\n\n${body}`;
}
