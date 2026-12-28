#!/usr/bin/env node
// @ts-check
import { main, print } from "../../../install/herdr/herdr-scratch.ts";
import { refuseUnknownFlags } from "../../../lib/cli-flags.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut onboard:herdr-check" });
print(await main(process.argv.slice(2)));
