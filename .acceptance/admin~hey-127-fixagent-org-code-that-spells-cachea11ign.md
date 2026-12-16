Every source line that built `~/.cache/a11ign` itself now asks `stateEntryPath`, so a declared `stateDir` moves that state too, and a ratchet fails the next line that spells it. A host that declares no `stateDir` keeps the same paths.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/state-dir-spelled.test.ts src/manager-spend-post.test.ts src/packaging/host-state-dir-wiring.test.ts
```

Mutation: restore any one `join(homedir(), ".cache", "a11ign", …)` default and "no source line under `src/` or `plugins/` spells the state directory" fails; restore `STORE="${HOME}/.cache/a11ign/trace/events.ndjson"` in `manager-spend-post.sh` and "a host that declares a `stateDir` has the store read from it" fails; make `crash-recover.ts` import `host-config.ts` at the top and "importing the crash recovery or the wake parsers reads no declaration" fails.
