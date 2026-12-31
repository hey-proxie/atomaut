#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { runFromCommandLine } from "../../ticket-mode/capture-command.ts";

const code = await exitCodeOf(runFromCommandLine);
if (code !== 0) process.exit(code);
