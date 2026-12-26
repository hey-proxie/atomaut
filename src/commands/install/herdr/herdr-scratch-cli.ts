#!/usr/bin/env node
// @ts-check
import { print, main } from "../../../install/herdr/herdr-scratch.ts";
import { refuseUnknownFlags } from "../../../lib/cli-flags.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut onboard:herdr-check" });
print(await main(process.argv.slice(2)));
