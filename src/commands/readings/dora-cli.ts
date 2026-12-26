#!/usr/bin/env node
// @ts-check
import { main } from "../../readings/dora.ts";

 
try {
  await main();
} catch (error: any) {
  process.stderr.write(`dora: ${String(error?.message ?? error)}\n`);
  process.exit(1);
}
