#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: the one sanctioned way to move the primary checkout: fetch, detach at origin/main, install if the lockfile moved, rebuild
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { printDrift, moveRequestedPrimary } from "./update-primary-program.ts";

refuseUnknownFlags(["--drift", "--repo="], { entry: import.meta.url, command: "node packages/agent-org/src/update-primary.ts" });
if (process.argv.slice(2).includes("--drift")) await printDrift();
else await moveRequestedPrimary();
