#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: close the issues a merged PR declared, because a bot merge does not close them itself
import { main } from "../close-rows-for-merged-pr.ts";

main();
