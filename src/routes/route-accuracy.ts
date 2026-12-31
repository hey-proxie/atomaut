#!/usr/bin/env node
import { exitCodeOf } from "../lib/processes/command-end.ts";
import { main } from "./route-accuracy-program.ts";

process.exit(await exitCodeOf(main));
