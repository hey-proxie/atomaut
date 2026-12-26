#!/usr/bin/env node
// @ts-check
import { runFromShell } from "../../../ticket-mode/ticket-process/command.ts";

await runFromShell(process.argv.slice(2));
