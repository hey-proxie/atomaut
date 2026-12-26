#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:worktree -- a ticket-mode worker makes its worktree in the repository it chose: `ticket:worktree <repo> [--from <branch> [--step <n>]]`
import { runFromCommandLine } from "../../ticket-mode/worktree-command.ts";

await runFromCommandLine();
