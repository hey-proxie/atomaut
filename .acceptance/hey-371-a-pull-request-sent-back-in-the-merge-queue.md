A pull request sent back by a trusted review while it is queued or armed is now taken out of the merge queue and held until a review approves it; so is one whose changed patch is being reviewed again. A refused removal, or a merge that beats it, is listed by `needs_attention`. The tests use the in-memory code host and reviewer.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/merge-holds/review.test.ts src/ticket-mode/merge-holds/sweep.test.ts src/ticket-mode/merge-holds/by-hand.test.ts src/ticket-mode/merge-holds/person.test.ts src/ticket-mode/followed-pulls/queue-removal.test.ts src/mcp/attention/lanes.test.ts
```
