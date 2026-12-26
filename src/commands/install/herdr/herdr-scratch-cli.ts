#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the command table's test reads this declaration only from a line comment
// command: onboard:herdr-check -- run onboard's herdr step on a scratch machine that has no herdr, against the pinned release, and read doctor's herdr rows there, on any host, touching only the directory it is given
import { print, main } from "../../../install/herdr/herdr-scratch.ts";
import { refuseUnknownFlags } from "../../../lib/cli-flags.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut onboard:herdr-check" });
print(await main(process.argv.slice(2)));
