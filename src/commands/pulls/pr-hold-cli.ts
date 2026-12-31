#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { main } from "../../pulls/pr-hold.ts";

process.exit(await exitCodeOf(main));
