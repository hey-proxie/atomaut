import type { CanaryState } from "../org-health/fleet-build-readings.ts";

/** A row (`owner/repo#n`) and the open pull request (`owner/repo#n`) whose `Closes` still names it. `halfKey` is the half's repository KEY (ADR 0040) and is absent for the primary's own: the key is the
 * subject's identity (`agent-org#7`) and is NOT the repository's basename, which a project may spell differently.
 */
export type ClosedUnderHalf = { row: string; half: string; halfKey?: string };

/** One tracker's open rows as the tick read them; `null` when the read was refused. */
export type TrackerRows = { repo: string; rows: readonly any[] | null };

/** The inputs of `closedUnderHalfOrders`: the pull requests, the trackers, the home repository, the record's folder, the machinery flags and the log. */
export interface ClosedUnderHalfOrdersInput {
  prs: readonly any[];
  trackers: readonly TrackerRows[];
  homeRepo: string;
  stateDir: string;
  state: CanaryState;
  log: (line: string) => void;
}

/** The inputs of `rowsClosedUnderOpenHalf`: the open pull requests, the trackers' open rows and the home repository. */
export interface ClosedRowsReadInput {
  prs: readonly any[];
  trackers: readonly TrackerRows[];
  homeRepo: string;
}

/** A row a closing reference names: its number, and the repository it is in. */
export interface ClosingRowRef {
  number: number;
  repo: string;
}

/** The inputs of `noteClosedRowsOfPr`: one open pull request, the trackers, the home repository, and the rows named so far. */
export interface ClosedRowsOfPrInput {
  pr: any;
  trackers: readonly TrackerRows[];
  homeRepo: string;
  found: Map<string, ClosedUnderHalf>;
}

/** The inputs of `noteClosedRow`: one closing reference of an open pull request, checked against the lists. */
export interface NoteClosedRowInput {
  pr: any;
  repo: string;
  ref: ClosingRowRef;
  trackers: readonly TrackerRows[];
  homeRepo: string;
  found: Map<string, ClosedUnderHalf>;
}

/** The key of the open pull request that closes a row, when it is not the primary's. */
export type HalfKey = { halfKey?: string };

/** The inputs of `freshClosedUnderHalfOrders`: the record file, and the same inputs as `rowsClosedUnderOpenHalf`. */
export interface ClosedUnderHalfPath extends ClosedRowsReadInput {
  path: string;
}
