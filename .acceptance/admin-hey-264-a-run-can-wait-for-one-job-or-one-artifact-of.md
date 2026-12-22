A declared CI wait can name one job or one artifact of a run, and a wait on a whole run that no runner takes wakes the worker once for each attempt (HEY-264).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-wait-ci-run.test.ts src/ticket-mode/wait-on/ci-run-judge.test.ts src/ticket-mode/wait-on/wait-parse.test.ts src/ticket-mode/wait-on/wait-read.test.ts plugins/github/ci-run.test.ts src/ticket-mode/worker-files.test.ts
```

Mutation: make `judgeArtifact` count an artifact of any attempt, and the older-attempt test of `pool-wait-ci-run.test.ts` fails.

Not checked live: the GitHub reads are held to a trimmed copy of the real run's answer, not to a call made by the released board.

Consumer-declaration: none -- no host file key changes. The code host contract's new fields and `readRunArtifacts` are optional, and an older plugin keeps whole-run waits as they were.
