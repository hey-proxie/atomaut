#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: settle every CLOSED row the board still shows at a live Status -- keyed on the board, never on a PR
import { main } from "../settle-closed-rows.ts";

main();
