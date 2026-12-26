#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: refuse any route onto main other than the open-PR merge queue
import { main } from "../../pulls/merge-queue.ts";

main();
