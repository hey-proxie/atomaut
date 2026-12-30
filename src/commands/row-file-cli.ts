#!/usr/bin/env node
// @ts-check
import { main } from "../row-file/row-file.ts";

try {
  await main();
} catch (error) {
  process.stderr.write(`row-file: failed before anything was filed: ${Error.isError(error) ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
