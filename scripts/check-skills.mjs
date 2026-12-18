#!/usr/bin/env node
/**
 * Repo hygiene for the kit itself:
 * - every skill folder has a SKILL.md with `name` (equal to the folder) and `description`
 * - every relative Markdown link resolves
 * - every tracked text file is plain ASCII
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEXT = /\.(md|mjs|js|cjs|json|ya?ml|txt)$|^LICENSE$|(^|\/)\.(gitignore|gitattributes|nvmrc)$/;
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function checkRepo(root) {
  const errors = [];
  const files = listFiles(root);

  errors.push(...checkSkills(root));

  for (const file of files.filter((path) => path.endsWith('.md'))) {
    errors.push(...checkLinks(root, file));
  }

  for (const file of files.filter((path) => TEXT.test(path))) {
    const lines = readFileSync(join(root, file), 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (/[^\x00-\x7F]/.test(line)) errors.push(`${file}:${index + 1}: non-ASCII character`);
    });
  }
  return errors;
}

export function parseFrontmatter(text) {
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  if (end < 0) return null;
  const fields = {};
  for (const line of lines.slice(1, end)) {
    const match = /^([a-zA-Z][\w-]*):\s*(.*)$/.exec(line);
    if (match) fields[match[1]] = match[2].replace(/^["']|["']$/g, '').trim();
  }
  return fields;
}

function checkSkills(root) {
  const errors = [];
  const skillsDir = join(root, 'skills');
  if (!existsSync(skillsDir)) return errors;
  for (const pack of readdirSync(skillsDir)) {
    const packDir = join(skillsDir, pack);
    if (!statSync(packDir).isDirectory()) continue;
    if (!NAME.test(pack)) errors.push(`skills/${pack}: pack name must be lowercase-with-dashes`);
    for (const skill of readdirSync(packDir)) {
      const skillDir = join(packDir, skill);
      if (!statSync(skillDir).isDirectory()) continue;
      const where = `skills/${pack}/${skill}`;
      const skillFile = join(skillDir, 'SKILL.md');
      if (!existsSync(skillFile)) {
        errors.push(`${where}: missing SKILL.md`);
        continue;
      }
      const fields = parseFrontmatter(readFileSync(skillFile, 'utf8'));
      if (!fields) {
        errors.push(`${where}/SKILL.md: missing frontmatter (--- name/description ---)`);
        continue;
      }
      if (fields.name !== skill) errors.push(`${where}/SKILL.md: name must be '${skill}' (got '${fields.name ?? ''}')`);
      if (!NAME.test(skill)) errors.push(`${where}: skill name must be lowercase-with-dashes`);
      if (!fields.description) errors.push(`${where}/SKILL.md: missing description`);
      else if (fields.description.length > 1024) errors.push(`${where}/SKILL.md: description over 1024 characters`);
    }
  }
  return errors;
}

function checkLinks(root, file) {
  const errors = [];
  const text = readFileSync(join(root, file), 'utf8').replace(/```[\s\S]*?```/g, '');
  for (const match of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[1];
    if (/^([a-z]+:|#|\/\/)/i.test(target)) continue;
    const path = decodeURI(target.split('#')[0]);
    if (!path) continue;
    if (!existsSync(resolve(root, dirname(file), path))) errors.push(`${file}: broken link ${target}`);
  }
  return errors;
}

function listFiles(root) {
  const git = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (git.status === 0 && git.stdout.trim()) {
    return git.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && existsSync(join(root, line)));
  }
  return walk(root, '');
}

function walk(root, rel) {
  const out = [];
  for (const name of readdirSync(join(root, rel))) {
    if (name === 'node_modules' || name === '.git') continue;
    const path = rel ? `${rel}/${name}` : name;
    if (statSync(join(root, path)).isDirectory()) out.push(...walk(root, path));
    else out.push(path);
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const errors = checkRepo(root);
  if (errors.length === 0) {
    process.stdout.write('check-skills: ok\n');
  } else {
    process.stderr.write(`check-skills: fail\n${errors.map((error) => `- ${error}`).join('\n')}\n`);
    process.exit(1);
  }
}
