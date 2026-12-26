// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- catches what a call throws; nothing here reaches `gh`, `herdr` or `git`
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
