#!/usr/bin/env node
// @ts-check
import { runCommand } from "../../ticket-mode/check-evidence/checks-command.ts";

runCommand(process.argv.slice(2));
