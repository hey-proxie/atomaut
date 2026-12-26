#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: work-tick -- one tick of the org: ask work-gate, hand the orders to wake. Runs on a timer.
import { main } from "./work-tick-program.ts";

main();
