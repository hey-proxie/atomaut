# `ticket:capture` captures the worker's branch, and refuses another checkout

The worker brief told a worker to run `atomaut ticket:capture`, which is the installed release, so the PNG showed the released page. Step 5a now installs the UI, builds it and runs `node src/bin.ts ticket:capture` from the worktree. `ticket:capture` refuses inside a different atomaut checkout than its own, and names the captured checkout on stderr.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/capture-command.test.ts
node --import ./src/test-host-setup.ts --test --test-name-pattern="capture a changed page" src/ticket-mode/pool.test.ts
```

The first command includes a test that runs the real `ticket:capture` from inside another checkout and expects exit 1 with both paths.
