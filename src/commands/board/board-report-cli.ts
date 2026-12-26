#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: generate the daily board report from GitHub and git, never from what an agent said
import { main } from "../../board/board-report.ts";

main();
