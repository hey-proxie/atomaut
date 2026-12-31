#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { main } from "../../ownership/owned-path-signoff.ts";

process.exit(await exitCodeOf(main));
