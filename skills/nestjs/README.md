# nestjs pack

Skills for NestJS APIs laid out as hexagonal bounded contexts: `core/domain`, `core/application`, primary adapters, secondary adapters, one module per context.

Each skill holds the method the APIs share. Paths, layer names, persistence, test tooling and hard rules belong to the repo: every skill sends the agent to the repo's `AGENTS.md` and the docs it links. A repo that needs more keeps its own skill under another name (for example `write-sqlite-repository` next to `write-repository`), or ejects the kit skill with `agent-kit eject <skill>`.

Loose files in this folder, such as this README, are never installed.
