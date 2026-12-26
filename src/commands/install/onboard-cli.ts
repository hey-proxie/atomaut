#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: onboard -- set this machine up to run atomaut: its host file, its repositories, its services and its conventions plugin, from a profile (`--profile`) and the secrets it asks for
import { onboardFromCommandLine } from "../../install/onboard.ts";

try {
  await onboardFromCommandLine();
} catch (error) {
  console.error(`atomaut onboard: ${(error as Error).message}`);
  process.exitCode = 2;
}
