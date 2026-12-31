#!/usr/bin/env node
import { main } from "./decision-confidence-post/decision-confidence-post-program.ts";
import { exitCodeOf } from "./lib/processes/command-end.ts";

process.exit(await exitCodeOf(main));
