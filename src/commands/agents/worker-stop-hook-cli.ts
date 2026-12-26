#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: worker:stop-hook -- the `Stop` hook every claimed worker is started with: it will not let a turn end on no open pull request and no declared state
import { main, readStdin } from "../../agents/worker-stop-hook.ts";

// eslint-disable-next-line unicorn/prefer-await, unicorn/prefer-top-level-await -- a top-level await would make every module that imports this file wait for the hook, which only the entry point runs
main(readStdin()).then(({ code, say }) => {
  if (say.length > 0) process.stderr.write(`${say.join("\n")}\n`);
  process.exit(code);
}, (error) => {
  process.stderr.write(`worker:stop-hook failed: ${String(error?.message ?? error)}\n`);
  process.exit(0);
});
