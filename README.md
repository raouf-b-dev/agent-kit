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
npm install --save-dev github:raouf-b-dev/agent-kit#v0.2.0
```

To move to another tag, remove the old pin first. npm 12 refuses to replace it in place:

```sh
npm uninstall @raouf-b-dev/agent-kit
npm install --save-dev github:raouf-b-dev/agent-kit#vX.Y.Z
npx agent-kit sync
```

A repo without Node can take skills only:

```sh
npx --allow-git=root github:raouf-b-dev/agent-kit#v0.2.0 sync
```

## Quiet runner

```sh
npx agent-run -- npx vitest run src/foo.spec.ts --reporter=minimal
```

A pass prints `ok: <command>`. A failure prints `fail: <command>` and the output from the first line that looks like an error, capped at 120 lines; with no such line, the last 80 lines. The exit code is the command's pass or fail (2 for a missing command).

## Output helpers

A repo keeps its own `check:agent` script, because what runs for a diff differs by repo. The helpers do the shared part:

```js
import { failureExcerpt, finish, listRepoChanges, runQuiet } from '@raouf-b-dev/agent-kit/output';

const scope = listRepoChanges(process.cwd(), ['origin/main', 'main']);
const result = runQuiet('npm run typecheck');
if (!result.ok) finish(1, ['agent-check: fail', failureExcerpt(result.text)]);
finish(0, [`agent-check: ok (${scope.files.length} file(s))`]);
```

| Helper | What it does |
| :--- | :--- |
| `runQuiet(command, cwd)` | Runs a shell command; returns `{ ok, text }` with stdout and stderr kept, not printed |
| `failureExcerpt(text, max = 120)` | The part of a failure worth reading (see Quiet runner) |
| `listRepoChanges(cwd, baseNames)` | Changed files: worktree, staged, untracked, plus this branch since the first base that exists |
| `parseNameList(text)`, `combineChanges(...lists)`, `quoteArg(file)` | Path list helpers |
| `finish(code, lines)` | Prints lines (stdout on 0, stderr otherwise) and exits |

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
| `core` | Skills for every repo. Empty so far |
| `nestjs` | `add-module`, `write-repository`, `architecture-boundary-guard`, `write-tests` for NestJS APIs in a hexagonal layout. Each holds the shared method and sends the agent to the repo's `AGENTS.md` for paths and rules |

`npx agent-kit packs` lists the packs of the installed version. A skill moves into a pack only when two repos carry the same skill; repo-specific facts never move.

## Versioning

Tags `vX.Y.Z` on `main`, notes in [CHANGELOG.md](CHANGELOG.md). Pin a tag; bumping it and running `agent-kit sync` is a reviewed change in the repo that takes it.

## License

[MIT](LICENSE)
