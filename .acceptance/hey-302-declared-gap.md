A limit a pull request body declares that contradicts a line of the ticket's Done-when or Acceptance is now a finding, unless the ticket's Decisions allow it. The reviewer is sent the Acceptance section, both briefs carry the rule, and `evals/review/declared-gap-2603` records the pull request that was approved in spite of one (HEY-302).

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test plugins/atomic-reviewer/declared-gap-rule.test.ts src/ticket-mode/brief-scope.test.ts src/ticket-mode/done-when.test.ts src/ticket-mode/pool-reviewers.test.ts src/review-eval.test.ts
```

Mutation: make `briefOf` in `pool-reviewers.ts` use `doneWhenOf` again, and "a ticket with only an Acceptance section sends its reviewer that section" fails.

Consumer-declaration: none -- no host file key changes.
