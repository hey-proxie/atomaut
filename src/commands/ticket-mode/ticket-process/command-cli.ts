#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the command table's test reads this declaration only from a line comment
// command: process -- a ticket's long-running processes: start, list, log, restart and stop one that outlives the session (HEY-261)
import { runFromShell } from "../../../ticket-mode/ticket-process/command.ts";

await runFromShell(process.argv.slice(2));
