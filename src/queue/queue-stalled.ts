#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: name the armed, green PRs that can never merge because they are behind and conflicting
import { main } from "./queue-stalled-program.ts";

main();
