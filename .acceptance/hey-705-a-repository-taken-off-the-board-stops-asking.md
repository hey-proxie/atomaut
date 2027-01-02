# HEY-705, step 1 of 2: a hold ends when its repository leaves clones

The board reads the host file's `clones` again beside every pass and releases every hold of a clone key no longer listed, whatever its kind, with one log line each. `release_repo` releases such a repository at once. A read that cannot say changes nothing.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/repo-holds/live-clones.test.ts src/mcp/host-tools/repository-hold-tool.test.ts
```
