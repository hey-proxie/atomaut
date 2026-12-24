A new `disarm` tool takes a pull request out of the merge queue, says its place and the checks at its head, and holds it (auto-merge off, `hold:board` on) until `arm` ends the hold. The tests use a fake GitHub.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/mcp/disarm-tool.test.ts src/ticket-mode/pull-routes/pull-disarm-route.test.ts src/ticket-mode/merge-holds/by-hand.test.ts src/ticket-mode/pull-arm-route.test.ts plugins/github/pulls/pull-record.test.ts plugins/github/merge-flow/merge-queue.test.ts
grep -n '^| .disarm. |' README.md
```
