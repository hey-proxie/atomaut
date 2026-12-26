#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: worker:state -- declare what a worker's turn ended on (waiting-ci | waiting-review | done | blocked), the one thing the gate reads instead of the pane
import { main } from "../../worker-state/command.ts";

// eslint-disable-next-line unicorn/prefer-await, unicorn/prefer-top-level-await -- a top-level await would make every module that imports this file wait for the command, which only the entry point runs
main().then((code) => process.exit(code), (error) => {
  process.stderr.write(`worker:state failed: ${String(error?.message ?? error)}\n`);
  process.exit(2);
});
