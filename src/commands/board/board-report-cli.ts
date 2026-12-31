#!/usr/bin/env node
// @ts-check
import { main } from "../../board/board-report.ts";
import { exitCodeOf } from "../../lib/processes/command-end.ts";

process.exitCode = await exitCodeOf(main);
