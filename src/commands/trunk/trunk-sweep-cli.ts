#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: sweep main for a gate failure while GITHUB_TOKEN-authored merges suppress every triggering event
import { main } from "../../trunk/trunk-sweep.ts";

main();
