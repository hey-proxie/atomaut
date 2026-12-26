#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: render the board's PDF from the same data the daily GitHub report reads
import { main } from "../../board/board-document.ts";

main();
