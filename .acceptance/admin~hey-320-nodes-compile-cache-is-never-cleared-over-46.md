`atomaut prune-compile-cache` limits Node's shared compile cache (step 1 of 2 of HEY-320): it lists unless started with `--timer`, the pile from before its first run waits for `--allow-clearing`, and every run and session the board starts has its own cache inside its private `TMPDIR`. No unit runs the command yet.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/compile-cache/compile-cache.test.ts src/session-tmp.test.ts src/ticket-mode/run-env.test.ts src/ticket-mode/run-isolation.test.ts src/packaging/git-spawn-classification.test.ts src/packaging/bin-commands.test.ts
npm run typecheck
npm run lint
```

Mutation: make `fateOf` in `src/compile-cache/aged-folder.ts` ignore `atimeMs` and the entry-in-use case fails; make `#isPressed` in `src/compile-cache/pace.ts` return false and both pressure cases fail; make `lostKeys` in `src/ticket-mode/run-env.ts` count `NODE_COMPILE_CACHE` and the HEY-320 assertion in `run-env.test.ts` fails.

`src/packaging/host-units.test.ts` (the `.zshenv` notes) is left out of the block because it needs git history; CI runs it.

Consumer-declaration: none -- no host file key or contract changes.
