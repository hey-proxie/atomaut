/** Test support: what `gate-runner.test.ts` and `gate-runner.e2e.test.ts` share. */
import type { ThrowingCall } from "../../../../src/lib/processes/thrown-by.types.ts";
import type { RefusalDetail, ThrownError } from "./gate-runner.types.ts";

/** How `run` refused: the error it threw; it fails when `run` threw nothing. */
export const refusalOf = (run: ThrowingCall): RefusalDetail => {
  const refused = thrownBy(run);
  if (refused === undefined) throw new Error("the call was expected to be refused");
  return refused.error as never;
};

/** What `run` throws, wrapped so a thrown `undefined` is told from a `run` that threw nothing (`undefined`). */
export function thrownBy(run: ThrowingCall): ThrownError | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return { error };
  }
}
