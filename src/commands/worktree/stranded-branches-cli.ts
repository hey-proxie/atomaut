#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: find pushed branches with no open PR, which are otherwise invisible to CI and review
import { main } from "../../worktree/stranded-branches.ts";

process.exitCode = main(process.argv.slice(2));
