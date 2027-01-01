#!/usr/bin/env node
/**
 * Prints the reading of a check-in burst (HEY-660): `node scripts/check-in-burst/host/analyse.ts <folder>`, on the host the board ran on.
 */
import { readRun, report } from "./analyse-program.ts";

process.stdout.write(`${report(readRun(process.argv[2]))}\n`);
