The board spends fewer of GitHub's GraphQL points: an event reads the one pull request it names, and the whole list of open pull requests is a safety net, held to half of the allowance at 40 open pull requests. What is left of each App's GraphQL and REST allowance, and the points each caller spent, are figures in the host's monitoring. `check_in` says when an allowance is under 20% or cannot be read.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/github/pulls/pull-snapshot/spend.test.ts plugins/github/allowances/allowances.test.ts src/ticket-mode/github-allowances/readings.test.ts src/ticket-mode/github-allowances/sweep.test.ts src/mcp/check-in/check-in-tool.test.ts
```
