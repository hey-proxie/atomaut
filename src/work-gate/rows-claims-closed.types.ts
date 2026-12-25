import type { ClosedClaimedRow } from "../claims/claim-stall.types.ts";
import type { ListedAgent } from "../agents/herdr-agents.ts";

/** Runs one tracker command and returns its text; the repository, when given, is the one the command is aimed at. */
export type TrackerCommandRunner = (arguments_: string[], repository?: string) => string;

/** A declared tracker a closed-claim read is aimed at. */
export interface ClosedClaimTracker {
  key: string;
  repo: string;
}

/** The options of `readClosedClaimedRows`. */
export interface ClosedClaimedRowsOptions {
  run?: TrackerCommandRunner;
  tracker?: ClosedClaimTracker;
  log?: (line: string) => void;
}

/** A closed claimed row as `readClosedClaimedRows` returns it; `tracker` is set for a row of a tracker other than the home one (agent-org#757). */
export type KeyedClosedClaimedRow = ClosedClaimedRow & { tracker?: ClosedClaimTracker };

/** A closed row as `readClosedClaimLabelRows` returns it; `repo` is set for a tracker other than the home one. */
export type ClosedLabelRow = { number: number; labels: ({ name?: string; } | string)[]; closedAt?: string; repo?: string; };

/** The closed label rows read against herdr's listing, with that listing. */
export interface ClosedLabelRowsWhenListed {
  rows: ClosedLabelRow[] | null;
  unread: string[];
  agents: ListedAgent[];
}

/** The closed label rows of every declared tracker, and the trackers whose read was refused. */
export interface ClosedLabelRowsRead {
  rows: ClosedLabelRow[] | null;
  unread: string[];
}

/** The inputs of one tracker's closed label read: the runner, and the repository it is aimed at (`undefined` for the home one). */
export interface ClosedLabelRowsOfOptions {
  run: TrackerCommandRunner;
  repo: string | undefined;
}

/** A pane herdr lists, with the status and paneless flag the closed-claim debris read needs. */
export interface ClosedClaimAgent {
  label: string;
  status?: string;
  paneless?: boolean;
}

/** A closed row whose claim labels are to be stripped. */
export interface ClosedClaimStrip {
  number: number;
  labels: string[];
  repo?: string;
}

/** A closed row that keeps its claim labels, because a listed holder still holds it. */
export interface ClosedClaimKept {
  number: number;
  holders: string[];
  repo?: string;
}

/** Which closed rows' claim labels are debris, and which are kept. */
export interface ClosedClaimDebris {
  strip: ClosedClaimStrip[];
  kept: ClosedClaimKept[];
}

/** The question whether a listed holder still holds a row closed at a given time. */
export interface ClosedRowHoldQuery {
  holder: string;
  closedAt: unknown;
  nowMs: number;
  status: string | undefined;
}

/** A read that was refused: where it was said, the repository, and why. */
export interface RefusedRead {
  log: (line: string) => void;
  repo: string;
  why: string;
}

/** The fields of a failed `gh` command that the refusal is read from. */
export interface FailedCommand {
  stderr?: unknown;
  status?: unknown;
  signal?: unknown;
  message?: unknown;
}
