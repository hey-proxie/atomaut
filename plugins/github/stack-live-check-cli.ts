#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:stack-live-check -- prove the stacked-pull-request retarget on GitHub before merge: a scratch branch stands in for the default branch, A is merged into it, stacked B is retargeted by the same sweep the board runs, and B's base is read back. Removes every branch and pull request it made, even when a step fails. Run it from the branch you want proved. Its one reading of GitHub is as the workers' account, the one the board's sweep acts as.
import { runCommand } from "./stack-live-check-command.ts";

await runCommand(process.argv.slice(2));
