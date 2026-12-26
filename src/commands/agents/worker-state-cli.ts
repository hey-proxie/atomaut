#!/usr/bin/env node
// @ts-check
import { main } from "../../worker-state/command.ts";

// eslint-disable-next-line unicorn/prefer-await, unicorn/prefer-top-level-await -- a top-level await would make every module that imports this file wait for the command, which only the entry point runs
main().then((code) => process.exit(code), (error) => {
  process.stderr.write(`worker:state failed: ${String(error?.message ?? error)}\n`);
  process.exit(2);
});
