#!/usr/bin/env node
import { runDoctor } from '../src/doctor.mjs';
import { ejectSkill } from '../src/eject.mjs';
import { kitVersion, listPacks } from '../src/kit.mjs';
import { finish } from '../src/output.mjs';
import { describeSync, syncRepo } from '../src/sync.mjs';

const USAGE = [
  'agent-kit - shared agent skills with three-way sync',
  '',
  'Usage:',
  '  agent-kit sync [--dry-run]   copy the packs named in .agents/agent-kit.json into .agents/skills/',
  '  agent-kit eject <skill>      make a kit skill the repo\'s own; sync stops touching it',
  '  agent-kit doctor             check the kit contract in this repo',
  '  agent-kit packs              list the packs this version ships',
  '  agent-kit --version',
];

const [command, ...rest] = process.argv.slice(2);
const repoRoot = process.cwd();

try {
  if (command === 'sync') {
    const dryRun = rest.includes('--dry-run');
    const plan = syncRepo(repoRoot, { dryRun });
    finish(0, describeSync(plan, { dryRun }));
  } else if (command === 'eject') {
    const skill = rest[0];
    if (!skill) finish(2, ['usage: agent-kit eject <skill>']);
    const result = ejectSkill(repoRoot, skill);
    finish(0, [
      result.already
        ? `agent-kit eject: ${skill} was already ejected`
        : `agent-kit eject: ${skill} is now the repo's own (${result.files} file(s) left the lock)`,
    ]);
  } else if (command === 'doctor') {
    const result = runDoctor(repoRoot);
    finish(result.ok ? 0 : 1, result.lines);
  } else if (command === 'packs') {
    finish(0, [`agent-kit v${kitVersion()} packs: ${listPacks().join(', ') || 'none'}`]);
  } else if (command === '--version' || command === '-v') {
    finish(0, [kitVersion()]);
  } else if (!command || command === 'help' || command === '--help' || command === '-h') {
    finish(0, USAGE);
  } else {
    finish(2, [`agent-kit: unknown command '${command}'`, '', ...USAGE]);
  }
} catch (error) {
  finish(1, [`agent-kit ${command}: fail`, `- ${error.message}`]);
}
