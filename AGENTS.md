# agent-kit

Shared agent tooling and skill packs, installed by other repos from a pinned tag. Public.

## Rules

1. Product-neutral. Name no product, customer, private repo or domain term in code, skills, docs, commits or PRs. Examples use generic paths (`src/foo.ts`).
2. No runtime dependencies. Node built-ins only; Node 24 or later.
3. Plain ASCII and LF line endings in every text file.
4. A skill joins a pack only when two repos carry the same skill, or when it is about how an agent works in any repo (`core` only). Its text points to the repo's `AGENTS.md` and docs for paths and rules; it never names one repo's paths.
5. Changing sync, eject or doctor behavior means changing the README table and the matching tests in the same PR.
6. User-facing changes go under `## [Unreleased]` in `CHANGELOG.md`.

## Layout

| Path | What |
| :--- | :--- |
| `bin/agent-run.mjs` | Quiet runner |
| `bin/agent-kit.mjs` | `sync`, `eject`, `doctor`, `packs` |
| `src/checks.mjs` | The engine behind `check:agent` and `verify`, exported as `@raouf-b-dev/agent-kit/checks` |
| `src/output.mjs` | Helpers exported as `@raouf-b-dev/agent-kit/output` |
| `src/steps.mjs` | Parallel steps and their report, exported as `@raouf-b-dev/agent-kit/steps` |
| `src/sync.mjs` | Three-way sync (`planSync` is pure; `applySync` writes) |
| `src/doctor.mjs`, `src/eject.mjs` | Contract check and eject |
| `skills/<pack>/<skill>/SKILL.md` | Skill packs |
| `scripts/check-skills.mjs` | Skill frontmatter, relative links, ASCII |

## Verify

The agent runs `npm run check:agent` before every push. It runs the unit tests and the skills check; a pass is one line. `npm run verify` is the same set and is what CI runs.

## Release

1. Move `## [Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD` and set `version` in `package.json`.
2. Merge to `main`.
3. Tag `vX.Y.Z` on `main` and publish a GitHub Release with that CHANGELOG section as notes.
