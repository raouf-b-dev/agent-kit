# agent-kit

Shared agent tooling for repos that coding agents work in:

- `agent-run`, a quiet command runner: one line on a pass, only the error block on a failure.
- `@raouf-b-dev/agent-kit/output`, the helpers a repo's own `check:agent` script is built from.
- Skill packs in the Agent Skills format, copied into a repo by `agent-kit sync` with three-way rules that never overwrite the repo's own edits.
- `agent-kit doctor`, which checks that a repo keeps the contract.

No runtime dependencies. Node 24 or later.

## Install

npm 12 refuses git dependencies by default. Allow the repo's own direct ones in its `.npmrc`:

```ini
allow-git=root
```

Then pin a tag as a dev dependency:

```sh
npm install --save-dev github:raouf-b-dev/agent-kit#v0.4.0
```

To move to another tag, remove the old pin first. npm 12 refuses to replace it in place:

```sh
npm uninstall @raouf-b-dev/agent-kit
npm install --save-dev github:raouf-b-dev/agent-kit#vX.Y.Z
npx agent-kit sync
```

A repo without Node can take skills only:

```sh
npx --allow-git=root github:raouf-b-dev/agent-kit#v0.4.0 sync
```

## Quiet runner

```sh
npx agent-run -- npx vitest run src/foo.spec.ts --reporter=minimal
```

A pass prints `ok: <command>`. A failure prints `fail: <command>` and the output from the test runner's list of failures, or else from the first line that looks like an error, capped at 120 lines; with no such line, the last 80 lines. The exit code is the command's pass or fail (2 for a missing command).

## Checks

A repo has two gates: `check:agent` before a push and `verify` before a merge. Both read one config, so there is one list to keep:

```js
// scripts/checks.mjs
import { runChecks, vitestRelated } from '@raouf-b-dev/agent-kit/checks';

const config = {
  base: 'develop',
  steps: [
    { id: 'lint', wave: 'static' },
    { id: 'typecheck', wave: 'static' },
    { id: 'test', wave: 'unit', slow: true, related: vitestRelated({ command: 'npx vitest' }) },
    { id: 'build', wave: 'browser', slow: true },
    { id: 'test:e2e', wave: 'browser', slow: true, needs: ['build'] },
  ],
  paths: [
    [/\.md$/, []],
    [/^e2e\//, ['lint', 'browser']],
    [/^src\//, ['static', 'unit', 'browser']],
  ],
};
const [mode, ...argv] = process.argv.slice(2);
await runChecks(config, { mode, argv });
```

```json
"check:agent": "node scripts/checks.mjs check:agent",
"verify": "node scripts/checks.mjs verify"
```

| Command | What runs |
| :--- | :--- |
| `npm run check:agent` | The fast steps the change can break, and the `related` form of a slow suite. Base: `develop`, or the epic branch this one was cut from |
| `npm run verify` | The fast and slow steps the change since `develop` can break. The slow ones start only when every fast one passed |
| `npm run verify all` | Every step |
| `npm run verify wave static,unit` | Only these groups, for a CI job |
| `npm run verify dry-run` | Nothing; prints the plan |

- A step runs the npm script named by its `id`, or its `command`. Mark a step `slow` when it takes minutes: browser tests, a production build, a smoke run, a whole suite with a `related` form.
- `paths` maps a changed file to step ids or waves. The first match wins, and `[]` means nothing. A file with no rule, an empty diff or no base branch runs every step.
- `always` runs a step for every change. `within: 'test'` drops a step when the whole suite that already holds it runs. `needs` names earlier steps that must pass first. Steps with the same `lane` never run together; slow steps share one by default.
- `verify` skips a step that already passed on the same files (see Passed steps). Set `reuse: false` on a step that writes files git ignores and a later step reads, such as a build, or that reads anything outside the repo. `verify all` and `check:agent` never skip.
- A pass is one line. A failure prints the errors and the path of the full log, `agent-kit-logs/` in the git folder. `--verbose` prints the output as it comes, for a person or CI. On GitHub Actions a failed step is also named on the run page and in the job summary.
- Flags work with or without dashes, because PowerShell drops `--`. `VERIFY_JOBS` sets how many steps run at once (default 4, or fewer on a small machine).

## Output helpers

The parts the engine is made of, for a script that needs something else:

```js
import { finish, listRepoChanges } from '@raouf-b-dev/agent-kit/output';
import { runSteps, stepReport } from '@raouf-b-dev/agent-kit/steps';

const start = performance.now();
const { files, base } = listRepoChanges(process.cwd(), ['origin/develop', 'develop', 'origin/epic/*']);
const results = await runSteps([
  { label: 'unit tests', command: 'npm test' },
  { label: 'typecheck', command: 'npm run typecheck' },
  { label: 'lint', command: 'npm run lint' },
]);
const report = stepReport('agent-check', `${files.length} file(s) since ${base}`, results, performance.now() - start);
finish(report.code, report.lines);
```

A pass prints one line:

```text
agent-check: ok in 35 s (12 file(s) since origin/epic/one; unit tests 35 s, typecheck 6.1 s, lint 5.2 s)
```

| Helper | What it does |
| :--- | :--- |
| `runQuiet(command, cwd)` | Runs a shell command; returns `{ ok, text }` with stdout and stderr kept, not printed |
| `failureExcerpt(text, max = 120)` | The part of a failure worth reading (see Quiet runner) |
| `listRepoChanges(cwd, baseNames)` | Changed files: worktree, staged, untracked, plus this branch since its base |
| `findBase(cwd, baseNames)` | The branch this one was cut from. Candidates are the first plain name that exists and every branch matching a name with `*`, never the current branch. The one with the fewest commits to HEAD wins; on a tie, the plain name |
| `runSteps(steps, { cwd, jobs = 2, reuse = false, onStart, onOutput, onEnd })` | Runs `{ label, command, env, lane, needs, reuse }` steps side by side, `jobs` at a time, in list order. Every step runs, also after a failure, except one whose `needs` name a step that did not pass. Put the slowest first. `env` adds variables for one step. Two steps with the same `lane` never run together: use it for test runs that each fill the CPU |
| `stepReport(name, scope, results, ms)` | Returns `{ code, lines }`: one line on a pass; on a failure, one error block for each failed step, and the names of the steps that did not run |
| `parseNameList(text)`, `combineChanges(...lists)`, `quoteArg(file)` | Path list helpers |
| `finish(code, lines)` | Prints lines (stdout on 0, stderr otherwise) and exits |

### Passed steps

`runSteps` records each step that passes, for the exact files it ran on. With `reuse: true`, a step recorded for the same files is not run again, so a pre-commit hook that repeats part of `check:agent` costs almost nothing right after it. Any edit, new file, other Node version or other install makes the step run again; so does another command. Files git ignores do not count, apart from the installed packages. Use `reuse` in a hook and in the later gate, never in `check:agent` itself. A step with `reuse: false` always runs.

## Skills

`.agents/agent-kit.json` names the packs a repo takes:

```json
{ "packs": ["core"] }
```

`agent-kit sync` copies each skill of those packs into `.agents/skills/<skill>/` and records what it installed in `.agents/agent-kit.lock.json`:

```json
{
  "version": "0.1.0",
  "packs": ["core"],
  "files": {
    ".agents/skills/write-tests/SKILL.md": { "pack": "core", "sha256": "9f2c..." }
  }
}
```

Commit both files. Sync changes files and prints a summary; it never commits. A run with nothing to change prints one line. `agent-kit sync --dry-run` prints the plan and writes nothing.

### Three-way rules

For each file, sync compares the kit's new text, the hash in the lock and the file in the repo. Line endings do not count as an edit.

| Situation | Action |
| :--- | :--- |
| In a selected pack, not in the lock, no folder of that name in the repo | Add it and record it in the lock |
| Same name already in the repo but not in the lock | Skip it and report a name clash. The repo's skill wins |
| In the lock, repo file still matches the lock hash | Replace it with the new version |
| In the lock, repo file was edited | Keep the edit and report it. Revert the edit to take updates, or eject the skill |
| In the lock, repo file deleted | Restore it |
| In the lock, removed from the kit, repo file unedited | Delete it |
| In the lock, removed from the kit, repo file edited | Keep it and eject the skill |
| Not in the lock | Never touched |

Removing a pack from `.agents/agent-kit.json` counts as removing its skills from the kit.

### Eject

```sh
npx agent-kit eject write-tests
```

The skill becomes the repo's own: its files leave the lock, the skill is recorded under `ejected`, and sync never touches that folder again.

### Kit skills stay generic

A kit skill tells the agent where repo facts live (the repo's `AGENTS.md` and docs) instead of naming paths of one repo. A repo that needs different steps writes its own skill under another name, or ejects the kit skill.

## Doctor

```sh
npx agent-kit doctor
```

Fails when any of these is false:

- `.agents/agent-kit.json` exists and names only packs this version ships.
- `.agents/agent-kit.lock.json` exists and was written by the installed kit version.
- `package.json`, when present, has a `check:agent` script.
- `AGENTS.md` has a `## Verify` section that names `check:agent` as the agent's gate before a push.
- Every file in the lock exists.

Edited files are listed, not failed. A pass is one line.

## Packs

| Pack | Contents |
| :--- | :--- |
| `core` | Skills for every repo: `lean-reading`, how to work in a repo without filling the context |
| `nestjs` | `add-module`, `write-repository`, `architecture-boundary-guard`, `write-tests` for NestJS APIs in a hexagonal layout. Each holds the shared method and sends the agent to the repo's `AGENTS.md` for paths and rules |

`npx agent-kit packs` lists the packs of the installed version. A skill moves into a pack when two repos carry the same skill, or into `core` when it is about how an agent works in any repo. Repo-specific facts never move.

## Versioning

Tags `vX.Y.Z` on `main`, notes in [CHANGELOG.md](CHANGELOG.md). Pin a tag; bumping it and running `agent-kit sync` is a reviewed change in the repo that takes it.

## License

[MIT](LICENSE)
