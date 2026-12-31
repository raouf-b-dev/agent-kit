# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2026-12-31

### Added

- `@raouf-b-dev/agent-kit/checks`: one engine for `check:agent` and `verify`. A repo gives one list of steps, each fast or slow, and one table from paths to steps. `check:agent` runs the fast steps a change can break, `verify` the fast and the slow ones, and both print one line on a pass. `verify all`, `verify wave a,b`, `verify dry-run` and `--verbose` are built in.
- `verify` does not repeat a step that `check:agent` passed on the same files.
- No base branch, an empty diff or a file without a rule runs every step.
- `vitestRelated` gives a slow Vitest suite a fast form for `check:agent`: only the tests of the changed files.
- `runSteps` steps accept `needs` (steps that must pass first) and `reuse: false`. `runSteps` takes `onStart`, `onOutput` and `onEnd`.

### Changed

- `stepReport` lists steps that did not run because a needed step failed apart from the failed ones.

## [0.3.0] - 2026-12-25

### Added

- `@raouf-b-dev/agent-kit/steps`: `runSteps` runs the steps of a `check:agent` script side by side and keeps going after a failure, and `stepReport` turns the results into one line on a pass, or one error block for each failed step.
- `runSteps` records what passed for the exact files it ran on. With `reuse: true`, for a pre-commit hook, a step that already passed on the same files is not run again.
- `listRepoChanges` accepts a base with `*`, such as `origin/epic/*`, and compares with the branch the current one was cut from. A child of an epic branch no longer counts the whole epic as its own change.
- `lean-reading` skill in the `core` pack: how to work in a repo without filling the context.

### Fixed

- `failureExcerpt` (and so `agent-run`) starts at the test runner's list of failures when there is one. Errors logged by passing tests no longer push the real failure out of the excerpt. Colour codes are dropped.
- `failureExcerpt` keeps the file name above the first ESLint error.
- README: the install commands work on npm 12, which refuses git dependencies by default. It also lists the steps to move to another tag.

## [0.2.0] - 2026-12-18

### Added

- `nestjs` pack: `add-module`, `write-repository`, `architecture-boundary-guard` and `write-tests` for NestJS APIs laid out as hexagonal bounded contexts. Each skill holds the shared method and sends the agent to the repo's `AGENTS.md` and docs for paths, persistence, test tooling and rules. A repo keeps its specific parts in its own skills under other names, or ejects a kit skill.

## [0.1.1] - 2026-12-18

### Fixed

- `failureExcerpt` (and so `agent-run`) also starts at ESLint error rows (`12:5  error  ...`), Prettier `[warn]` lines and the heavy X failure marker, instead of falling back to the last 80 lines of a lint run.

## [0.1.0] - 2026-12-18

### Added

- `agent-run`: quiet command runner. One line on a pass; on a failure, the output from the first error line, capped at 120 lines.
- `@raouf-b-dev/agent-kit/output`: `runQuiet`, `failureExcerpt`, `listRepoChanges`, `parseNameList`, `combineChanges`, `quoteArg` and `finish` for a repo's own `check:agent` script.
- `agent-kit sync`: copies the packs named in `.agents/agent-kit.json` into `.agents/skills/` with three-way rules and records them in `.agents/agent-kit.lock.json`. `--dry-run` prints the plan only.
- `agent-kit eject <skill>`: makes a kit skill the repo's own.
- `agent-kit doctor`: checks the config, the lock, the `check:agent` script, the `## Verify` section of `AGENTS.md` and the installed files.
- An empty `core` pack.
- CI: unit tests, skill frontmatter, relative links and plain ASCII on Linux and Windows.
