#!/usr/bin/env node
// @ts-check
import { runCommand } from "../../ticket-mode/run-log-command.ts";

runCommand(process.argv.slice(2));
