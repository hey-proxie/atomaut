#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../lib/processes/command-end.ts";
import { main } from "../worker-profile.ts";

process.exitCode = await exitCodeOf(main);
