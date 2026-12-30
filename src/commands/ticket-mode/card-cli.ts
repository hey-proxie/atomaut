#!/usr/bin/env node
// @ts-check
import { runCommand } from "../../ticket-mode/check-evidence/card-command.ts";

runCommand(process.argv.slice(2));
