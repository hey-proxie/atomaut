#!/usr/bin/env node
// @ts-check
import { main, readStdin } from "../../agents/worker-stop-hook.ts";

// eslint-disable-next-line unicorn/prefer-await, unicorn/prefer-top-level-await -- a top-level await would make every module that imports this file wait for the hook, which only the entry point runs
main(readStdin()).then(({ code, say }) => {
  if (say.length > 0) process.stderr.write(`${say.join("\n")}\n`);
  process.exit(code);
}, (error) => {
  process.stderr.write(`worker:stop-hook failed: ${String(error?.message ?? error)}\n`);
  process.exit(0);
});
