A live reviewer whose verdict is posted on the head has finished, so it no longer stops an idle board from starting one run; one with no verdict yet, or with a re-review under way, still does. `docs/guide/services.md` says what is learnt, where, which statistic, the defaults and the idle rule. Step 2 of 2 of HEY-290.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/sample.test.ts src/ticket-mode/host-pressure/peaks.test.ts src/ticket-mode/host-pressure/admission.test.ts src/ticket-mode/host-pressure/pool-fit.test.ts
npm run typecheck
npm run lint
```

Mutation: count every live reviewer in `pool-fit.ts`'s `isStillReviewing` and the finished-reviewer test in `pool-fit.test.ts` fails; drop its `rereview === true` and the still-reviewing test fails.

Consumer-declaration: none -- no host file key or contract changes.
