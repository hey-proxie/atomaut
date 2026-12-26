# HEY-423: the brief's pr:open step outranks an old house notes line

A house notes file that exists is never overwritten, so it may still tell workers to open pull requests with `gh`. Step 6 of the work brief, draft and ready, now says to open the pull request only with the `pr:open` command, over any line under "On this machine". The hook's refusal of a non-draft create names `pr:open` too.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/worker-files/pull-request-and-stack.test.ts src/ticket-mode/hook/refusals.test.ts src/ticket-mode/hook-mentions.test.ts
```
