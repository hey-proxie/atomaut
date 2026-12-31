#!/usr/bin/env node
// @ts-check
import { main } from "../../board/board-summary-check.ts";
import { exitCodeOf } from "../../lib/processes/command-end.ts";

process.exit(await exitCodeOf(main));
