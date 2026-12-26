#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: take or release a hold on a pull request, the record merge-guard reads before treating it as free
import { main } from "../../pulls/pr-hold.ts";

main();
