#!/usr/bin/env node
// @ts-check
import { main } from "./ui-asset/ui-asset-program.ts";

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(`ui-asset: ${(error as Error).message}`);
  process.exitCode = 1;
}
