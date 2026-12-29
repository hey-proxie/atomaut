#!/usr/bin/env node
// @ts-check
import { thrownFields } from "../../lib/thrown.ts";
import { main } from "../../worker-state/command.ts";

try {
  process.exit(await main());
} catch (error) {
  process.stderr.write(`worker:state failed: ${String(thrownFields(error).message ?? error)}\n`);
  process.exit(2);
}
