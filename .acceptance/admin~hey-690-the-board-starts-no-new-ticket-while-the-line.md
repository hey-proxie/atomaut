While the jobs of a GitHub organisation have waited longer than `tickets.githubLineMinutes` (15 by default), the board starts no ticket that would open a new pull request there, and starts again once they wait under a third of it. `tickets.openPullLimits` limits a repository's open pull requests, off unless set. `check_in`, `board_status` and the host's monitoring carry the figures.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/github-line plugins/github/workflow-runs/job-line.test.ts src/mcp/logs/github-line.test.ts
```

Mutation: make `isNewWork` in `src/ticket-mode/github-line/gate.ts` answer false, and the first test of `gate.test.ts` fails, since the held ticket starts.
