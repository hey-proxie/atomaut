HEY-114: a worker's brief (and a review round's) and both planners' briefs carry an evidence time budget (more than 45 minutes: a stop rule, parallel or CI, duration and stop rule in the outcome's reason; "N runs" is a maximum), and `needs_attention` lists a running run whose declared `until` is more than 60 minutes ahead as a `long-wait` item (a question, not a stall). The operator run routes it to the chairman.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/evidence-budget.test.ts src/mcp/attention/long-wait.test.ts src/ticket-mode/operator/items.test.ts
grep -c "stop rule" docs/wake-on-event.md
grep -c "in CI" docs/wake-on-event.md
```

Mutation: drop `...longWaitItems(entries, now)` from `attentionItems`, or `${EVIDENCE_BUDGET_RULE}` from `briefText`, and the new tests fail.

Consumer-declaration: none -- no host file key or contract changes.
