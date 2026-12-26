#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: say whether today's board edition exists as a Discussion (exit 0 yes, 1 no, 2 could not ask)
import { main } from "../../board/board-discussion.ts";

main();
