The board moves a project's checkout by running its declared `beforeTick` when the checkout has been behind origin for 10 minutes or its last run failed, raises a host alert when the checkout is more than 1 h behind, the command failed, or origin could not be fetched for 1 h, and the doctor no longer clones a declared repository that the code host now names differently or does not answer for.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/project-checkout/mover.test.ts src/ticket-mode/project-checkout/reading.test.ts src/ticket-mode/clone-install/sweep.test.ts src/ticket-mode/host-alerts.test.ts src/install/doctor.test.ts
```

Mutation: remove the `GRACE_MS` comparison in `moveCheckout`, and the "behind for less than 10 minutes runs nothing" test fails; make `missingCloneCheck` ignore the code host's answer, and the HEY-247 doctor tests fail.

Consumer-declaration: none -- no host file key or contract changes; the record is a file in the checkout's `.git`.
