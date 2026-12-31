#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "./lib/processes/command-end.ts";
import { main } from "./row-reachability/row-reachability-program.ts";

process.exit(await exitCodeOf(main));
