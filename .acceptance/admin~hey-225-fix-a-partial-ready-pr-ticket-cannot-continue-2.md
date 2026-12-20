A test that the run timeline words a `requeued` event with `why: "continue"` (HEY-225) as `Queued again · what remains of a merged partial run`. It needs the `continue` requeue kind and its timeline wording from https://github.com/hey-proxie/atomaut/pull/2523, so it passes once that pull request has merged.

Acceptance:
```bash
cd ui && ./node_modules/.bin/rstest run --config rstest.config.ts src/run-detail/run-detail-timeline.test.tsx
```

Mutation: remove the `continue` entry from `REQUEUE_WORDS` in `ui/src/run-detail/run-timeline-model.ts` and the new case fails (the wording reads `undefined`).

Consumer-declaration: none -- a test only.
