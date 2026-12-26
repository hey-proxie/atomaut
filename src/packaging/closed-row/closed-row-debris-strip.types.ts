import type { Agent } from "../../claims/idle-claimant.types.ts";

/** A closed row still carrying a claim, as the strip reads it: `repo` names a tracker other than the home one. */
export type ClosedRow = { number: number; labels: ({ name?: string } | string)[]; closedAt?: string; repo?: string };

/** What the code host was asked to take off a row: the repository it is in, the row, and the labels. */
export type StripRequest = { repo: string; number: number; labels: string[] };

/** One tick's input to the strip: the closed rows read (null when not read), the trackers unread, and herdr's listing. */
export type StripTickInput = { rows: ClosedRow[] | null; agents: Agent[]; unread?: string[]; };

/** The settings of one strip tick: the clock it reads, and the row number whose label removal is refused. */
export type StripTickOptions = { nowMs?: number; refuse?: number };

/** The settings of the fake code host that holds the closed rows. */
export type HoldingOptions = { refuse?: number; trackers?: string[]; aim?: boolean };
