A blocker of queued tickets that nobody is working on (no run, or a run finished without a merge, or a loop) is listed by `needs_attention` after 30 minutes, in the watching lane, and goes once the blocker moves.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/dead-blockers/detect.test.ts src/ticket-mode/dead-blockers/sweep.test.ts src/ticket-mode/unblocked/sweep.test.ts src/ticket-mode/operator/items.test.ts
```

Consumer-declaration: none -- nothing a consumer sets changes.
