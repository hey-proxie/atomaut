/**
 * The types of `merged-pull.ts`.
 */

import type { PullRequest } from "../../../readings/wakes-per-row.ts";
import type { TraceEvent } from "../../store.ts";
import type { Gh } from "../github-events.types.ts";

/** What a reading of the merged pull requests holds as it goes: what is merged and closed already, the events read, and the rows not read. */
export type MergedReading = { merged: Set<string>; closed: Set<number | null>; rowRepo: string; gh: Gh; events: TraceEvent[]; unreadRows: number[]; stopped: boolean; };

/** What of one pull request and the rows it closes is still to read. */
export type Pending = { pull: boolean; rows: number[]; };

/** The inputs of reading what is pending of one pull request. */
export type PullRead = { pull: PullRequest; pending: Pending; rowRepo: string; gh: Gh; };

/** The events read so far of a pull request, and what is still to read. */
export type PendingSink = { events: TraceEvent[]; left: Pending; };

/** The inputs of reading a pull request's own events. */
export type PendingPullInput = { pull: PullRequest; rowRepo: string; gh: Gh; };

/** The inputs of reading the events of the rows still pending. */
export type PendingRowsInput = { rowRepo: string; gh: Gh; };
