The board asks git once for each commit of a repository's default branch about the paths runs claim: one `ls-tree` and one `log`, however many paths, and nothing at a commit already read. Step 2 of 3.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/moved-paths/programs.test.ts src/ticket-mode/moved-paths/read.test.ts src/ticket-mode/moved-paths/refresh.test.ts src/ticket-mode/moved-paths/overlap.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/moved-paths/read.e2e.test.ts src/ticket-mode/moved-paths/same-answers.e2e.test.ts src/ticket-mode/moved-paths/carried-answers.e2e.test.ts src/ticket-mode/moved-paths/rewritten-answers.e2e.test.ts
```
