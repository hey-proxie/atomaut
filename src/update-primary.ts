#!/usr/bin/env node
// @ts-check
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { printDrift, moveRequestedPrimary } from "./update-primary-program.ts";

refuseUnknownFlags(["--drift", "--repo="], { entry: import.meta.url, command: "node packages/agent-org/src/update-primary.ts" });
if (process.argv.slice(2).includes("--drift")) await printDrift();
else await moveRequestedPrimary();
