#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ask whether a PR's checks actually ran and passed, never trusting mergeStateStatus alone
import { main } from "../../pulls/merge-guard.ts";

main();
