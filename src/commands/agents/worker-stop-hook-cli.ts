#!/usr/bin/env node
// @ts-check
import { main } from "../../agents/worker-stop-hook.ts";
import { thrownFields } from "../../lib/thrown.ts";
import { readStdin } from "../../worker-stop-hook/payload.ts";

/** Says what the hook has to say, and returns the code to exit with. */
async function runHook(): Promise<number> {
  const { code, say } = await main(readStdin());
  if (say.length > 0) process.stderr.write(`${say.join("\n")}\n`);
  return code;
}

try {
  process.exit(await runHook());
} catch (error) {
  process.stderr.write(`worker:stop-hook failed: ${String(thrownFields(error).message ?? error)}\n`);
  process.exit(0);
}
