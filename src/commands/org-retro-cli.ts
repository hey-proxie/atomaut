#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: org-retro -- the last 24 hours of the org, as numbers, for `ceo`'s daily retrospective (#2938).
import { main } from "../org-retro.ts";

main();
