#!/usr/bin/env node
// @ts-check
import { serve } from "../../ticket-mode/server.ts";
import { startExitCode } from "../../ticket-mode/server/start-exit.ts";
import { stopWasmCodeCollection } from "../../ticket-mode/server/wasm-code-collection.ts";

stopWasmCodeCollection();
try {
  await serve();
} catch (error) {
  process.stderr.write(`ticket:serve: ${String((error as Error)?.message ?? error)}\n`);
  process.exit(startExitCode(error));
}
