#!/usr/bin/env node
// @ts-check
import { runCommand } from "../../ticket-mode/check-evidence/page-reports-command.ts";

runCommand(process.argv.slice(2));
