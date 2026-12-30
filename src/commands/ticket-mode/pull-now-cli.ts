#!/usr/bin/env node
// @ts-check
import { printPullNow } from "../../ticket-mode/pull-reading/pull-now-command.ts";

const url = process.argv[2] ?? "";
await printPullNow(url);
