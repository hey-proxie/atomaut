#!/usr/bin/env node
// @ts-check
import { main } from "../../board/board-schedule-liveness.ts";
import { exitCodeOf } from "../../lib/processes/command-end.ts";

process.exit(await exitCodeOf(main));
