#!/usr/bin/env node
// @ts-check
import { main } from "./closes-mismatch-check/closes-mismatch-check-program.ts";
import { exitCodeOf } from "./lib/processes/command-end.ts";

process.exit(await exitCodeOf(main));
