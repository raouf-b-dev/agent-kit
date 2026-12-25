#!/usr/bin/env node
/**
 * The agent's gate before a push. The kit is small, so it always runs the
 * whole suite: unit tests and the skills check. A pass is one line.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { finish } from '../src/output.mjs';
import { runSteps, stepReport } from '../src/steps.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const steps = [
  { label: 'tests', command: 'node --test "test/*.test.mjs"' },
  { label: 'skills', command: 'node scripts/check-skills.mjs' },
];

const start = performance.now();
const results = await runSteps(steps, { cwd: root });
const report = stepReport('agent-check', 'whole repo', results, performance.now() - start);
finish(report.code, report.lines);
