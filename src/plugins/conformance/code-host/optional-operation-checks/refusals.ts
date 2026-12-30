/** How these checks ask for what cannot be done: a repository no host holds, and a call that must reject. */

import type { PromiseCall } from "../optional-operation-checks.types.ts";

/** A repository no host holds (contract 1.18). */
export const MISSING_REPOSITORY = "no-such-owner/no-such-repository";

/**
 * Whether the call REJECTS, or throws before it answers a promise: how an operation of contract 4.0 refuses what it cannot do.
 * @param call the operation to try, which answers a promise
 */
export async function rejects(call: PromiseCall): Promise<boolean> {
  try {
    await call();
    return false;
  } catch {
    return true;
  }
}
