HEY-567, step 1 of 2: a plan step recorded as stacked on the open step below it opens no pull request while that one is open. It waits for the merge, brings in the final head and the default branch, and takes the brief's `pr:open` step. No brief of a stacked step names `gh pr create`.

The block runs the brief's cases and the queued stacked step's cases. On the base, the HEY-567 cases for the wait and the A11-557 brief case fail.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/worker-files/pull-request-and-stack.test.ts src/ticket-mode/queue/queue-stacked-step.test.ts
```
