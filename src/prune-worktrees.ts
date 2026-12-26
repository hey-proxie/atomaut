#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: remove fully-merged, clean linked worktrees, and name every other one as dirty
import { main } from "./prune-worktrees-program.ts";

await main();
