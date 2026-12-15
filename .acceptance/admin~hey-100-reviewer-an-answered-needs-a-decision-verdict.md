A `needs a decision` verdict a person has answered gets a fresh review at the same head, automatically and through `review` with `restart: true`, and the reviewer is known by the slug of the reviewer App the host declares (HEY-100).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-decision-rereview.test.ts src/ticket-mode/pull-review-route.test.ts src/ticket-mode/reviewer-port.test.ts src/ticket-mode/queue/queue-rereview.test.ts src/ticket-mode/pool-decision-verdict.test.ts plugins/atomic-reviewer/prompt.test.ts
```

Consumer-declaration: none -- no setting is added. A host that declares a reviewer App with a slug now has that account's reviews read as the reviewer's.
