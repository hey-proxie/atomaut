#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: rescue one file's change off a stranded branch WITHOUT reverting what main gained since
import { main } from "../../worktree/rescue-hunk.ts";

main();
