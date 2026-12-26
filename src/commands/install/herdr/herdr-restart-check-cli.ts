#!/usr/bin/env node
// @ts-check
import { COMMAND, print, main, signalled } from "../../../install/herdr/herdr-restart-check.ts";
import { refuseUnknownFlags } from "../../../lib/cli-flags.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: `atomaut ${COMMAND}` });
print(await main(process.argv.slice(2), { stopped: signalled() }));
