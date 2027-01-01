/**
 * `check_in`'s lines on GitHub's allowances (HEY-692): each that is under 20% or could not be read, as the board worded it. PURE.
 * @module
 */
import type { CheckInReads } from "./check-in-reads.types.ts";

/** The lines of the allowances among the board's signals `signals`; none when every one is read and enough is left. */
export const allowanceLines = (signals: CheckInReads["signals"]): string[] =>
  (signals.value?.signals ?? []).filter(({ kind }) => kind.startsWith("github-allowance-")).map(({ reason }) => reason);
