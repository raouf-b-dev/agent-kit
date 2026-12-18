#!/usr/bin/env node
/**
 * The agent's gate before a push. The kit is small, so it always runs the
 * whole suite: unit tests and the skills check. A pass is one line.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { failureExcerpt, finish, runQuiet } from '../src/output.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const steps = [
  ['tests', 'node --test "test/*.test.mjs"'],
  ['skills', 'node scripts/check-skills.mjs'],
];

for (const [label, command] of steps) {
  const result = runQuiet(command, root);
  if (!result.ok) finish(1, ['agent-check: fail', `ran: ${label}`, '', `## ${label}`, failureExcerpt(result.text)]);
}
finish(0, [`agent-check: ok (ran: ${steps.map(([label]) => label).join(', ')})`]);
