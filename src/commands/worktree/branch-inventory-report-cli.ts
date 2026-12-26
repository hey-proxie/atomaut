#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: produce the #623 four-fact inventory of every branch on origin with no open PR and commits
import { main } from "../../worktree/branch-inventory-report.ts";

main();
