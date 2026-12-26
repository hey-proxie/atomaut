#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the command table's test reads this declaration only from a line comment
// command: herdr-upkeep:rows -- write doctor's herdr plugin row for the Mac's recorded plugin state, before and after upkeep, into a directory, on any host, from a stand-in
import { main } from "../../../install/herdr-upkeep/herdr-upkeep-rows.ts";

process.exitCode = main(process.argv.slice(2));
