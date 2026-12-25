# A pull request red on its description alone is watched once the description is edited

The checks a description decides are listed in `.github/body-checks.json`, which `pr-body-edit.yml` and the board both read. Red on them alone and not edited since, a followed pull request says what to add; edited, it is watched until the rerun is red again or none starts within 5 minutes, and a worker's pull request gets no round meanwhile. A fork's is never watched.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/body-checks/*.test.ts src/ticket-mode/followed-pulls/body-red.test.ts src/ci-one-run-per-push.test.ts src/mcp/attention/lanes.test.ts plugins/github/workflow-runs/ci-run.test.ts plugins/github/pulls/pull-feedback.test.ts src/ticket-mode/board-signals/board-signals.test.ts
```
