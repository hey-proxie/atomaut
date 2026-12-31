#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { runFromCommandLine } from "../../ticket-mode/remote-access/pair-command.ts";

process.exit(await exitCodeOf(runFromCommandLine));
