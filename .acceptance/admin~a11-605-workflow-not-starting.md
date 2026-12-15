A11-605: a `workflow-not-starting` signal clears when the workflow's file on the default branch no longer declares the stuck event, or is gone, and is kept whenever the file cannot be read, is not text, does not parse, or the code host cannot read files. Without this, a workflow moved off a stuck trigger (a11ign's `dependabot-auto.yml` once A11-566 regenerates it) never creates another run on that event, so nothing ever clears the signal.

- `detect.ts`: `declaredEvents(text)` reads the events of a workflow's `on:` (string, list or map; `on` read as the string "on", not YAML 1.1's `true`), null when it does not parse or has no `on:`. `withoutUndeclared(stuck, declared)` drops a trigger whose file is `"missing"` or lacks its event, and keeps one it could not tell about.
- `sweep.ts`: after `stillStuck`, each stuck workflow's file is read once at the default branch through `readRepoPath` at every read, and the result decides the record and the signals. The log says why a reported trigger was dropped.

Acceptance:
```bash
npm run typecheck && npm run lint
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/workflow-startups/detect.test.ts src/ticket-mode/workflow-startups/sweep.test.ts src/packaging/copied-tool-fixture.test.ts
```

Mutation: make `withoutUndeclared` return its `stuck` unchanged, and the a11ign-after-regeneration, file-gone, dropped-trigger and `withoutUndeclared` tests fail; make it drop on a null entry, and the could-not-be-read tests fail; read `on` with YAML 1.1 and the key-`on` test fails.

Consumer-declaration: none -- no host file key or contract changes; `readRepoPath` (contract 4.5) is already optional and the sweep keeps every trigger on a host without it.
