#!/usr/bin/env node
// @ts-check
import { main, print, signalled } from "../../../install/herdr/herdr-restart-check.ts";
import { COMMAND } from "../../../install/herdr/herdr-restart-check/command-words.ts";
import { refuseUnknownFlags } from "../../../lib/cli-flags.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: `atomaut ${COMMAND}` });
print(await main(process.argv.slice(2), { stopped: signalled() }));
