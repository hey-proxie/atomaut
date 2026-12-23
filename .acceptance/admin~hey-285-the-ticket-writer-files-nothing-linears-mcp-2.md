A new-ticket request that failed and that the board does not ask again, such as one whose one retry also failed, is now one `request-failed` item in `needs_attention`, in Needs you, with its failure, its text (cut to 500 characters) and how to ask again. A retried run is marked, so dismissing its retry does not list the first failure (HEY-285, step 2 of 3).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/mcp/attention/failed-requests.test.ts src/mcp/attention/lanes.test.ts src/mcp/needs-attention.test.ts src/ticket-mode/operator/items.test.ts src/ticket-mode/failed-retry.test.ts
```

Mutation: in `src/mcp/attention/failed-requests.ts`'s `failedForGood`, remove `run.retried !== true`, and "HEY-285: dismissing a retry, failed or not, does not bring the first failure back" fails.
