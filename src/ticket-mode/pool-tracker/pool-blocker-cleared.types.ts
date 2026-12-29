import type { NamingPull } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";

/** A pull request a run is said to name in its reason, as the review of the run: its repository and its address. */
export type ReviewPull = { repo: string; url: string };

/** What the code host read of a run's ticket's pull requests: `key` is the run's, `pulls` the ones found, and `now` the time of the read. */
export type NamingRead = Readonly<{ key: string; pulls: readonly NamingPull[]; now: number }>;

/** How a test parks a needs-human run: its question, whether it holds its pull request, the pull request's state, its body and whether the tracker links it. */
export type Parked = Readonly<{ reason?: string; held?: boolean; state?: PullState; body?: string | "none"; linked?: boolean }>;

/** A pull request as a test seeds it on the code host: its body and its state. */
export type SeededPull = Readonly<{ body: string; state: "open" | "merged" | "closed" }>;

/** The clock a test gives the pool: the time now, in milliseconds. */
export type WorldClock = () => number;

/** Puts back what a test replaced, such as the process's stderr write. */
export type Restore = () => void;
