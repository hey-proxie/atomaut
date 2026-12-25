import type { ClosedClaimedRow } from "../../claims/claim-stall.types.ts";
import type { ListedPaneStatus } from "./index.types.ts";
import type { LineSink } from "../index.types.ts";

/** The closed claimed rows of a read, and the panes the read saw. */
export interface ClosedClaimsInput {
  rows: ClosedClaimedRow[] | null;
  agents: ListedPaneStatus[] | null;
}

/** The lines a closed claim's order is said on, keyed by `tracker#row`, each with the stand it was said for. */
export type ClosedLines = Record<string, string>;

/** The options of `closedClaimsNow`: the repository, the instance test, the log, and the lines file's reader and writer. */
export interface ClosedClaimsOptions {
  repo?: string;
  isInstance?: (session: string) => boolean;
  log?: LineSink;
  trackerRepo?: string;
  stateDir?: string;
  read?: (path: string) => ClosedLines;
  write?: (path: string, lines: ClosedLines) => void;
}
