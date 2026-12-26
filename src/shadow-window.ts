#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: shadow-window -- ONE tick of the candidate gate beside the live one, over a copy of the state, appended to a diff record
import { main } from "./shadow-window-program.ts";

await main();
