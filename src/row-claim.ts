#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: check, claim, or decline a tracker row by reading its labels, the record, never git history
import { main } from "./row-claim-program.ts";

await main();
