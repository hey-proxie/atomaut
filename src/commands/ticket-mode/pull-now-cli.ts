#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:pull-now -- print a pull request's head and description as JSON: `ticket:pull-now <pull request url>` (A11-290)
import { printPullNow } from "../../ticket-mode/pull-now-command.ts";

const url = process.argv[2] ?? "";
await printPullNow(url);
