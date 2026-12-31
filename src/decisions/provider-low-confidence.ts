#!/usr/bin/env node
import { exitCodeOf } from "../lib/processes/command-end.ts";
import { main } from "./provider-low-confidence-program.ts";

process.exit(await exitCodeOf(main));
