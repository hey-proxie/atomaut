#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { main } from "../../trunk/trunk-revert-guard.ts";

process.exit(await exitCodeOf(main));
