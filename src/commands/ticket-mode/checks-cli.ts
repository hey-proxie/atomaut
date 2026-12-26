#!/usr/bin/env node
// @ts-check
import { runCommand } from "../../ticket-mode/checks-command.ts";

runCommand(process.argv.slice(2));
