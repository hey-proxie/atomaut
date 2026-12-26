#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: list every git stash entry with the branch it was made on, since git alone will not say
import { main } from "../../worktree/stash-whose.ts";

main();
