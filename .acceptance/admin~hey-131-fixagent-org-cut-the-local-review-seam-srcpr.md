Ticket mode's local review (`ticket:review-local`) takes `pr:open`'s base rule (`baseFrom` and `ORIGIN_HEAD_ARGS`) from `src/lib/diff-base.ts`, which imports nothing, instead of from `src/pr-open.ts`. The ticket side no longer reaches `pr-open.ts`, so the three seams it led to left `KNOWN_SEAMS`, which is now empty, and the local-review files joined `CLOSED`. The rule is unchanged.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/packaging/row-mode-cycle.test.ts src/ticket-mode/local-review.test.ts
bash -c '! grep -n "follow-up: pr-open" src/packaging/row-mode-cycle.test.ts'
bash -c '! grep -nF "../pr-open.ts" src/ticket-mode/local-review.ts'
```

Mutation: import `baseFrom` and `ORIGIN_HEAD_ARGS` from `pr-open.ts` in `local-review.ts` again (re-exporting them there) and both "the reviewer gate and its port reach no row-mode module" and "the ticket side reaches row mode only through a listed seam" fail.

Consumer-declaration: none -- no host-file key, command or contract changes; only where a module's code lives.
