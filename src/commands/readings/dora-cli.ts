#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { thrownFields } from "../../lib/thrown.ts";
import { main } from "../../readings/dora.ts";

 
try {
  process.exitCode = await exitCodeOf(main);
} catch (error) {
  process.stderr.write(`dora: ${String(thrownFields(error).message ?? error)}\n`);
  process.exit(1);
}
