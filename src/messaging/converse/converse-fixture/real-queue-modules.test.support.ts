/** The real queue's modules, loaded here once when the project declares it; otherwise its tests are skipped. */

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { RealLoad, RealModules } from "./real-queue-modules.test.support.types.ts";

/** The real queue reads the project's declaration at import, so ATOMAUT_HOST is set BEFORE the first import, once, for this process. */
const HOST_FILE = join(homedir(), "repos", "a11y-witness", ".agent-org", "host.json");
if (!process.env.ATOMAUT_HOST && existsSync(HOST_FILE)) process.env.ATOMAUT_HOST = HOST_FILE;

/**
 * The real queue's modules, or why they would not load here. A skip that fires always would be a check that never runs.
 */
async function loadReal(): Promise<RealLoad> {
  try {
    const [identity, stances, depth, delivery, queueing, codes, wake] = await Promise.all([
      import("../../../prompt-session/sender-identity.ts"), import("../../../prompt-session/stance-declaration.ts"), import("../../../prompt-session/queue-depth-refusals.ts"),
      import("../../../prompt-session/deliver-or-queue.ts"), import("../../../prompt-session/queue-order.ts"), import("../../../prompt-session/exit-codes.ts"), import("../../../ticket-mode/seat-prompt/handoff-queue.ts")]);
    return { port: { session: { ...identity, ...stances, ...depth, ...delivery, ...queueing, ...codes }, wake } };
  } catch (error) {
    return { reason: `the real queue cannot load here: ${messageOf(error).split("\n", 1)[0]}` };
  }
}

function messageOf(error: unknown): string {
  return Error.isError(error) ? error.message : String(error);
}

export const real = await loadReal();
/** Why the real queue's tests are skipped here, or false when it loaded. */
export const skipReason = "reason" in real ? real.reason : false;

/** The real modules, for a test that runs only when they loaded: a skipped test never asks. */
export function realModules(): RealModules {
  if ("reason" in real) throw new TypeError(real.reason);
  return real.port;
}
