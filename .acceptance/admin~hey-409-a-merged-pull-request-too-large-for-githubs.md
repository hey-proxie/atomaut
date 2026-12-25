A merged pull request whose diff GitHub refuses as `too_large` has its sections read from its list of files, names the markdown files with no patch as unread, and is not asked for that diff again. What a merge declared is read from its description, with no diff. Any other refusal rejects and is asked again, and a work run whose blocker's findings could not be learned stays held.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/github/pulls/merged-findings.test.ts src/ticket-mode/pool-ticket-text/findings-file.test.ts src/ticket-mode/pull-declaration.test.ts src/ticket-mode/declaration-wait.test.ts src/ticket-mode/pool/blocker-declarations-and-batch-talks.test.ts plugins/github/sync-gh-guard.test.ts
```

Mutation: in `plugins/github/pulls/merged-findings.ts`, make `isTooLarge` answer false, and the HEY-409 tests of the files path fail.
