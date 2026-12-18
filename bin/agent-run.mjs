#!/usr/bin/env node
/**
 * Run one command. A pass prints one line. A failure prints from the first
 * error, capped at 120 lines. Passing logs never reach the agent.
 *
 *   agent-run -- npx vitest run src/foo.spec.ts --reporter=minimal
 */
import { failureExcerpt, runQuiet } from '../src/output.mjs';

const args = process.argv.slice(2);
const start = args[0] === '--' ? 1 : 0;
const command = args.slice(start).join(' ').trim();

if (!command) {
  process.stderr.write('usage: agent-run -- <command>\n');
  process.exit(2);
}

const result = runQuiet(command, process.cwd());
if (result.ok) {
  process.stdout.write(`ok: ${command}\n`);
  process.exit(0);
}

process.stderr.write(`fail: ${command}\n${failureExcerpt(result.text)}\n`);
process.exit(1);
