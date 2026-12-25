/** The seams of `stripClosedClaims`: the label edit, the writer of each line, the repository the rows are in, and the clock. */
export type ClosedClaimStripSeams = {
  gh?: (commandArguments: string[]) => unknown;
  say?: (line: string) => void;
  repo?: string;
  nowMs?: number;
};
