#!/usr/bin/env node
// @ts-check
import { runCommand } from "../../ticket-mode/check-evidence/plant-failure-command.ts";

await runCommand(process.argv.slice(2));
