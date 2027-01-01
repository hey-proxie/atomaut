#!/usr/bin/env node
import { skillCostAnswer } from "../../ticket-mode/skill-cost/command.ts";

try {
  console.log(skillCostAnswer(process.argv.slice(2), process.env));
} catch (error) {
  process.stderr.write(`atomaut skill-cost: ${(error as Error).message}\n`);
  process.exitCode = 1;
}
