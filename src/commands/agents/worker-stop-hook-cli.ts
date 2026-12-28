#!/usr/bin/env node
// @ts-check
import { main, readStdin } from "../../agents/worker-stop-hook.ts";

/** Says what the hook has to say, and returns the code to exit with. */
async function runHook(): Promise<number> {
  const { code, say } = await main(readStdin());
  if (say.length > 0) process.stderr.write(`${say.join("\n")}\n`);
  return code;
}

try {
  process.exit(await runHook());
} catch (error: any) {
  process.stderr.write(`worker:stop-hook failed: ${String(error?.message ?? error)}\n`);
  process.exit(0);
}
