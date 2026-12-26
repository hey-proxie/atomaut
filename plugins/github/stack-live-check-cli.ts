#!/usr/bin/env node
// @ts-check
import { runCommand } from "./stack-live-check-command.ts";

await runCommand(process.argv.slice(2));
