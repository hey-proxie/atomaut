#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the command table's test reads this declaration only from a line comment
// command: budget -- how many parallel jobs and how much memory this caller may use now (HEY-143), and the leases a heavy command takes from the board's jobserver
import { runFromShell } from "../../../ticket-mode/jobserver/budget-command.ts";

await runFromShell(process.argv.slice(2));
