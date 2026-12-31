#!/usr/bin/env node
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { main } from "../../outside/outside-reports.ts";

process.exit(await exitCodeOf(main));
