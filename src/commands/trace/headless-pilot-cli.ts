#!/usr/bin/env node
// @ts-check
import { main } from "../../trace/headless-pilot/headless-pilot.ts";

try {
  await main();
} catch (error) {
  process.stderr.write(`headless-pilot: ${Error.isError(error) ? error.stack ?? error.message : String(error)}\n`);
  process.exit(1);
}
