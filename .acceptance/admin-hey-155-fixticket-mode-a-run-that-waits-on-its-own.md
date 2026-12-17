A run whose `working` note waits `until: merged` on a pull request it opened has that pull request reviewed once its required checks are green (HEY-155). The run's wait watch asks the pool for the reviewer through the person's start path (`reviewByHand`), once for each head, and the reviewer's changes-requested verdict reaches the idle worker through the existing trouble prompt. A wait `until: reviewed`, a pull request the run did not open, a red or still-running required check and a head that already has a verdict start nothing from the wait.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-wait-own-review.test.ts src/ticket-mode/pool-wait-pulls.test.ts
```

Mutation: in `readAndTell` (`pool-wait-pulls.ts`), drop the `startOwedReviews` call and the HEY-155 tests that expect a reviewer, a second head's review and the changes-requested prompt fail; in `owedReviews`, drop the `until === "merged"` check and the wait-until-reviewed test fails.

Consumer-declaration: none -- no host file key or contract changes.
