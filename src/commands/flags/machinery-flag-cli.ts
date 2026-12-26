#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: machinery:flag -- turn a machinery flag on or off, or list them: `on|off <name> [--signals=a,b] --session=<you>`, or `list`
import { main } from "../../flags/machinery-flag.ts";

process.exitCode = main(process.argv.slice(2));
