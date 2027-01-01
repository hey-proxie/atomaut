#!/usr/bin/env node
import { improveAnswer } from "../../ticket-mode/improvements/command.ts";
import { boardOf } from "../../ticket-mode/improvements/sources.ts";

try {
  console.log(await improveAnswer(process.argv.slice(2), () => boardOf(process.env)));
} catch (error) {
  process.stderr.write(`atomaut improve: ${(error as Error).message}\n`);
  process.exitCode = 1;
}
