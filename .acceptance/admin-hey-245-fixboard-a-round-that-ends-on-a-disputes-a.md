A feedback round whose newest reply is a "Disputes a decision:" or "Plan cannot be met:" comment ends `needs-human` under `contradicts`, with the dispute's line and the comment's link, and a reply by the workers' GitHub App now counts as a reply on a host whose board acts as another account.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-feedback-round-end.test.ts src/ticket-mode/feedback-round-end.test.ts src/review-trust.test.ts src/ticket-mode/reviewer-port.test.ts
```

Mutation: drop `workersLogin` from `replyAuthorsOf`, and the HEY-245 pool tests fail (the worker's reply is no reply).

Consumer-declaration: none -- no host file key or contract changes; the workers' App slug is read from the `github.identity.workers` the host already declares.
