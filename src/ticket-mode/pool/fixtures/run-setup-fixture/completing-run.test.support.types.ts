/** The shapes of a completing run. */

import type { TicketSource } from "../../../../plugins/contracts/tracker.types.ts";
import type { PullState } from "../../../../plugins/contracts/tracker-records.types.ts";

/** A comment the board posts on a ticket: the ticket key it is posted to, and its body. */
export type PostedComment = { key: string; body: string };

export type CompletingOptions = {
  state?: string; pull?: PullState; refuse?: number; keywords?: TicketSource["keywords"]; note?: string; without?: "complete";
  pulls?: Record<string, PullState>; description?: string;
  comments?: PostedComment[];
  refuseComments?: number;
};

/** The tracker a completing run is read through: the state, pull request and notes it answers with, and the calls it records. */
export type CompletingTrackerGiven = { state: string; pull: PullState; pulls?: Record<string, PullState>; keywords?: TicketSource["keywords"]; note: string | null; refuse: number; comments?: PostedComment[]; refuseComments: number; without?: "complete"; reads: string[][]; calls: [string, string][] };
