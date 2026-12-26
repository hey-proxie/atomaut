#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:watchdog -- restarts the instance when it is stalled, from outside its event loop (A11-363)
import { main } from "../../ticket-mode/watchdog.ts";

process.exitCode = await main(process.argv.slice(2));
