#!/usr/bin/env node
// @ts-check
import { runCommand } from "../../install/shell-command/command-exit.ts";
import { updateFromArgv } from "../../install/update.ts";

await runCommand("update", async () => {
  try {
    return await updateFromArgv(process.argv.slice(2));
  } catch (error) {
    console.error(`atomaut update: ${(error as Error).message}`);
    return 2;
  }
});
