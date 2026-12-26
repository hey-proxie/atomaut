#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: tool:check -- check that host.json's `tool` is the installed version, and with `--fix` point it at the installed link and rewrite the `gh` wrapper, and nothing else
import { checkFromCommandLine, REFUSED } from "./host-tool-cli-program.ts";

try {
  process.exitCode = await checkFromCommandLine();
} catch (error) {
  console.error(`tool:check: ${(error as Error).message}`);
  process.exitCode = REFUSED;
}
