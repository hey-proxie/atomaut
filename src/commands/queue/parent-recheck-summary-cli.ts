#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: read a node:test TAP log and print its failing subtests by name -- #744, never a fixed tail
import { main } from "../../queue/parent-recheck-summary.ts";

main();
