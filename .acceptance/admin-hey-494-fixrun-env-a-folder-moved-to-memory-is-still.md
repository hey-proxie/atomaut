A folder the preload makes in memory has a symbolic link of its name in the session's `TMPDIR`, so a program that lists `TMPDIR` for it finds it; a link that cannot be made means the folder is made on the drive (HEY-494).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/memory-folder/preload.test.ts src/ticket-mode/memory-folder/preload.e2e.test.ts src/ticket-mode/memory-folder/limits.test.ts src/ticket-mode/run-environment/run-isolation.test.ts
```

Mutation: make `linkFor` in `preload.ts` answer null and `preload.test.ts` and `preload.e2e.test.ts` fail.

Consumer-declaration: none -- no host file key changes.
