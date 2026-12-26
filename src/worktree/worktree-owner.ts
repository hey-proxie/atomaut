#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: print which session stamped a worktree, so a session can tell whose tree it is standing in
import { main } from "./worktree-owner-program.ts";

main();
