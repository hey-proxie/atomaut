`needs_attention` lists one `release-failed` item when `release.yml` fails on a served repository's default branch, with the first error line of the failed job, and drops it when a later release run succeeds. Before this, a release could fail for an hour and a half with nothing listed (HEY-303, step 2 of 2).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/release-runs/sweep.test.ts plugins/github/workflow-standing.test.ts plugins/github/conformance.test.ts src/plugins/fakes/code-host.test.ts src/mcp/attention/lanes.test.ts
```

Mutation: in `src/ticket-mode/release-runs/sweep.ts` make `signalsOf` answer `[]` for a standing that could not be read, and the "keeps the item as it was" test fails.

Consumer-declaration: none -- the code host contract gains one optional operation (4.16); no host file key changes.
