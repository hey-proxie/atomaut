#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: update -- move this install to the newest release (or `--version vX.Y.Z`, or `--channel main`), and restart the instance and the ui; it applies within minutes, and a BREAKING release drains first unless `--force`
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
