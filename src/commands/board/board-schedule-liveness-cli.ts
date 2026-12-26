#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: say whether the board report's cron is still arriving, and comment once if not
import { main } from "../../board/board-schedule-liveness.ts";

main();
