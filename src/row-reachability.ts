#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: compute whether a row is actually startable from the tree, never from a label alone
import { main } from "./row-reachability-program.ts";

main();
