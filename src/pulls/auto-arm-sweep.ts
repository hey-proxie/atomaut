#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: arm auto-merge on open PRs that predate auto-arm.yml and were never armed
import { main } from "./auto-arm-sweep-program.ts";

main();
