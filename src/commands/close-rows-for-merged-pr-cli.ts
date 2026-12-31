#!/usr/bin/env node
// @ts-check
import { main } from "../close-rows-for-merged-pr/close-rows-for-merged-pr.ts";
import { exitCodeOf } from "../lib/processes/command-end.ts";

process.exit(await exitCodeOf(main));
