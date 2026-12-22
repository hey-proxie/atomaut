The board learns what a run holds (`memory.current` less file cache and reclaimable slab, plus swap) instead of the kernel's `memory.peak`, expects the second largest of a run kind's newest five peaks, and no longer lets a `reviewer-` scope (or, on a calm host with room, a lease) stop an idle board from starting one run. Peaks start afresh in `held-memory-peaks.json`. Step 1 of 2 of HEY-290.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/sample.test.ts src/ticket-mode/host-pressure/peaks.test.ts src/ticket-mode/host-pressure/admission.test.ts src/ticket-mode/host-pressure/pool-fit.test.ts src/ticket-mode/host-pressure/services.test.ts src/ticket-mode/jobserver/service.test.ts
npm run typecheck
npm run lint
```

Mutation: count `memory.current` whole in `sample.ts`'s `scopeOf` and the page-cache test in `sample.test.ts` fails; take the largest peak of a run key in `peaks.ts` and the one-heavy-run test fails; add the `reviewer-` scope check back to `admission.ts` and the finished-reviewer test fails.

Consumer-declaration: none -- no host file key or contract changes; the learnt-peaks file in the state directory is the board's own.
