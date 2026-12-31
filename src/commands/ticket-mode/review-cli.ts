#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { reviewFromShell } from "../../ticket-mode/review-command.ts";

process.exit(await exitCodeOf(reviewFromShell));
