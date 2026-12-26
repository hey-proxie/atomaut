#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: command:check -- check that the `atomaut` your shell runs is the installed tool, and with `--fix` replace what is not (an alias, a function or a file on PATH) with the installed shim, keeping a backup of the file
import { checkFromCommandLine, REFUSED } from "./shell-command-cli-program.ts";

try {
  process.exitCode = await checkFromCommandLine();
} catch (error) {
  console.error(`command:check: ${(error as Error).message}`);
  process.exitCode = REFUSED;
}
