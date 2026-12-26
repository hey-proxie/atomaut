#!/usr/bin/env node
import { watch } from "./loop-watch-program.ts";

try {
  await watch(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`loop-watch: ${Error.isError(error) ? error.message : String(error)}\n`);
  process.exitCode = 2;
}
