#!/usr/bin/env node
// @ts-check
import { firstLine } from "../class-repeat/class-row-filing.ts";
import { main } from "./class-repeat-program.ts";

try {
  await main();
} catch (error) {
  process.stderr.write(`class-repeat: matching incidents to a class failed (${firstLine(error)}) (#4633)\n`);
}
