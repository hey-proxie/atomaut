#!/usr/bin/env node
// @ts-check
import { main } from "../close-rows-sweep/close-rows-sweep.ts";
import { exitCodeOf } from "../lib/processes/command-end.ts";

process.exit(await exitCodeOf(main));
