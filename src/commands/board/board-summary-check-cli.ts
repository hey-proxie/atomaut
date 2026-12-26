#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: check on the morning of an edition whether that day's hand-written board summary exists
import { main } from "../../board/board-summary-check.ts";

main();
