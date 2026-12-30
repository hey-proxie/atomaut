#!/usr/bin/env node
// @ts-check
import { checkFromCommandLine, REFUSED } from "./host/host-tool-cli-program.ts";

try {
  process.exitCode = await checkFromCommandLine();
} catch (error) {
  console.error(`tool:check: ${(error as Error).message}`);
  process.exitCode = REFUSED;
}
