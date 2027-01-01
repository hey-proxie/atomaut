#!/usr/bin/env node
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { evalCommand } from "../../ticket-eval/command.ts";
import { sweepForCommand } from "../../ticket-eval/run/sweep-for-command.ts";

const leftovers = await sweepForCommand();
for (const line of leftovers) process.stderr.write(`eval: ${line}\n`);
process.exitCode = await exitCodeOf(() => evalCommand(process.argv.slice(2), (text) => process.stdout.write(text)));
