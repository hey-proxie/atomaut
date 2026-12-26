#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: carry a stalled agent/* branch from a DETACHED checkout -- merge origin/main in and push, without ever checking the branch out locally, so it cannot collide with wherever its owner already has it (#656)
import { main } from "../../worktree/carry-branch.ts";

main();
