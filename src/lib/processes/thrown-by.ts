import type { ThrowingCall, ThrownFault } from "./thrown-by.types.ts";

/** What `spawn` threw, or `undefined` when it returned: the exit status and stderr of a child that failed. */
export function thrownBy(spawn: ThrowingCall): ThrownFault | undefined {
  try {
    spawn();
    return undefined;
  } catch (error) {
    return error as ThrownFault;
  }
}
