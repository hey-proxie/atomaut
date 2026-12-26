#!/usr/bin/env node
// @ts-check
import { main } from "../../readings/wakes-per-row.ts";

void (async () => {
  try {
    await main();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
})();
