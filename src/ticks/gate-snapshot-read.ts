#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: gate-snapshot-read -- what the gate last stored of the open pull requests, the open rows and the board, with the age of each
import { main } from "./gate-snapshot-read-program.ts";

process.exitCode = main(process.argv.slice(2));
