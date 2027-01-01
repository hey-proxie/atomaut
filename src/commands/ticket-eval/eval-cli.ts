#!/usr/bin/env node
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { evalCommand } from "../../ticket-eval/command.ts";

process.exitCode = await exitCodeOf(() => evalCommand(process.argv.slice(2), (text) => process.stdout.write(text)));
