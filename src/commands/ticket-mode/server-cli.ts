#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:serve -- ticket mode's instance on 127.0.0.1: the queue, the pool of workers and their API, with no page. `ticket:ui` is the page
import { serve } from "../../ticket-mode/server.ts";
import { startExitCode } from "../../ticket-mode/server/start-exit.ts";

try {
  await serve();
} catch (error) {
  process.stderr.write(`ticket:serve: ${String((error as Error)?.message ?? error)}\n`);
  process.exit(startExitCode(error));
}
