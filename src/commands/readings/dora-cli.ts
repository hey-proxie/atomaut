#!/usr/bin/env node
// @ts-check
import { thrownFields } from "../../lib/thrown.ts";
import { main } from "../../readings/dora.ts";

 
try {
  await main();
} catch (error) {
  process.stderr.write(`dora: ${String(thrownFields(error).message ?? error)}\n`);
  process.exit(1);
}
