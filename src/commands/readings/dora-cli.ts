#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: dora -- the four DORA metrics, per repository, from the registry and GitHub (a11ign/a11ign#3135, ADR 0041 decision 7).
import { main } from "../../readings/dora.ts";

 
try {
  await main();
} catch (error: any) {
  process.stderr.write(`dora: ${String(error?.message ?? error)}\n`);
  process.exit(1);
}
