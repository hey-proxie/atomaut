#!/usr/bin/env node
import { exitCodeOf } from "../lib/processes/command-end.ts";
import { main } from "./provider-confidence-program.ts";

process.exit(await exitCodeOf(main));
