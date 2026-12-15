HEY-23 step 2 of 2: `docs/guide/ticket-mode.md` names `stack-merge <owner/repo>` among the windowed forms (six now), with what it reads, that it takes `Pass: present` only, and that a stacked pull request a person settled is named in the handoff. Documentation only; step 1 (merged) holds the code and its tests.

Acceptance:
```bash
grep -q 'Six specs are a window over one source' docs/guide/ticket-mode.md && grep -q '`stack-merge <owner/repo>`' docs/guide/ticket-mode.md
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/readme-pages.test.ts
```

Mutation: restore "Five specs" and drop the `stack-merge` sentence and the grep fails.

Consumer-declaration: none -- no host file key changes.
