#!/usr/bin/env node
// @ts-check
import { runFromShell } from "../../../ticket-mode/jobserver/budget-command.ts";

await runFromShell(process.argv.slice(2));
