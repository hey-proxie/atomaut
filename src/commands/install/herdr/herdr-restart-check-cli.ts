#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the command table's test reads this declaration only from a line comment
// command: herdr:restart-check -- restart a scratch herdr under two stand-in runs and see the board's own restart pass resume them, writing what it saw into a directory, without touching the host's herdr
import { COMMAND, print, main, signalled } from "../../../install/herdr/herdr-restart-check.ts";
import { refuseUnknownFlags } from "../../../lib/cli-flags.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: `atomaut ${COMMAND}` });
print(await main(process.argv.slice(2), { stopped: signalled() }));
