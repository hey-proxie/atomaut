#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: wakes:per-row -- how many model turns the org started for each merged row, and what they cost in bytes (a11ign/a11ign#3452, chairman 2026-10-04).
import { main } from "../../readings/wakes-per-row.ts";

void (async () => {
  try {
    await main();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
})();
