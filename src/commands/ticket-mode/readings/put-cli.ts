#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../../../lib/processes/command-end.ts";
import { main } from "../../../ticket-mode/readings/put-command.ts";

process.exit(await exitCodeOf(main));
