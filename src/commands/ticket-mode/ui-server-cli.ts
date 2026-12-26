#!/usr/bin/env node
// @ts-check
import { startExitCode } from "../../ticket-mode/server/start-exit.ts";
import { serve } from "../../ticket-mode/ui-server.ts";

try {
  await serve();
} catch (error) {
  process.stderr.write(`ticket:ui: ${String((error as Error)?.message ?? error)}\n`);
  process.exit(startExitCode(error));
}
