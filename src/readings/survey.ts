#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: batch several small grep/read/gh-jq checks into ONE call -- engineer.md's "batch related small checks into one command rather than several" habit, given a tool to reach for (#2690).
import { main } from "./survey-program.ts";

main();
