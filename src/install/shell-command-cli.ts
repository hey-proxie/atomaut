#!/usr/bin/env node
// @ts-check
import { checkFromCommandLine, REFUSED } from "./shell-command/shell-command-cli-program.ts";

try {
  process.exitCode = await checkFromCommandLine();
} catch (error) {
  console.error(`command:check: ${(error as Error).message}`);
  process.exitCode = REFUSED;
}
