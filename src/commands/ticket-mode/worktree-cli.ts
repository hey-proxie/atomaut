#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { runFromCommandLine } from "../../ticket-mode/worktree-command.ts";

process.exit(await exitCodeOf(runFromCommandLine));
