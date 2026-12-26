#!/usr/bin/env node
// @ts-check
import { onboardFromCommandLine } from "../../install/onboard.ts";

try {
  await onboardFromCommandLine();
} catch (error) {
  console.error(`atomaut onboard: ${(error as Error).message}`);
  process.exitCode = 2;
}
