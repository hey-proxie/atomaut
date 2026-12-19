The weekly pin against a11ign's `scripts/ci-health.ts` guards the reading contract the board consumes -- the reading name `ci-health` and schema 1, beside the heading, the seven-day window and the date derivation -- and runs the script's own pipeline rather than only matching its text: a copy of the script and its five import files, planted with the project's two external imports stubbed, writes a reading over fixture runs through `readRepository`, `renderReading` and `writeReading`, and this repo's `parseReadingText` accepts it under the script's own name and schema, with a reading of another schema refused beside it. The named-project-tree fixture moves with the pin.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ci-health-liveness.test.ts src/packaging/named-project-tree.test.ts
git clone --depth 1 https://github.com/a11ign/a11ign.git /tmp/atomaut-rows-acceptance
ATOMAUT_TEST_PROJECT_TREE=/tmp/atomaut-rows-acceptance pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/work-gate-a11ign-readers.test.ts src/ci-health-liveness.test.ts
npm run typecheck
```

Mutation: accept schema 2 in `problemWithSchema` in `src/ticket-mode/readings/reading.ts` and the runtime test's tampered-document control fails; revert the pin's reading assertions to the `alreadyPosted` rule and the pin test fails against today's rows checkout, which no longer carries it.

Consumer-declaration: none -- no host file key or contract changes.
