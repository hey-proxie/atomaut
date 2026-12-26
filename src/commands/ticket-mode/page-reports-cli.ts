#!/usr/bin/env node
// @ts-check
import { runCommand } from "../../ticket-mode/page-reports-command.ts";

runCommand(process.argv.slice(2));
