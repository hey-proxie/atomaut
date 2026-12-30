#!/usr/bin/env node
// @ts-check
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { updateFromCommandLine } from "./update-tool/update-tool-program.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: "node src/update-tool.ts" });
await updateFromCommandLine();
