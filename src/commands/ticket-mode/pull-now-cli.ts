#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { printPullNow } from "../../ticket-mode/pull-reading/pull-now-command.ts";

const url = process.argv[2] ?? "";
process.exit(await exitCodeOf(() => printPullNow(url)));
