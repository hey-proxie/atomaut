import type { PullState } from "../../../plugins/contracts/tracker-records.types.ts";
import type { TicketRead } from "../../ticket-source/ticket-read.types.ts";
import type { ApprovedPull, RoundCause, RunEvent } from "../run-log.types.ts";

/** What the board did about the round of a ticket: the pull requests that left it, and whether the round went with them. */
export type RoundSettled = Readonly<{ left: readonly string[]; dropped: boolean }>;

/** What settles a Decisions round with no worker: the ticket's text the reviewer's approval was judged against, read at `read.readAt` before the pull requests were, the head of each pull request it approved, and `now`. */
export type Settlement = Readonly<{ read: TicketRead; approved: readonly ApprovedPull[]; now: number }>;

/** The pull requests a settled round waits on, and the states of those read. */
export type RoundSettle = { left: readonly string[]; states: Readonly<Record<string, PullState>> };

/** The states of a round's pull requests as they were read, and when. */
export type PullStatesAt = Readonly<{ states: Readonly<Record<string, PullState>>; now: number }>;

/** An approved round's pull requests, and when they were read. */
export type ApprovedRound = Readonly<{ approved: readonly ApprovedPull[]; readAt: number; now: number }>;

/** The cause of a round that was dropped, and why. */
export type DroppedRoundCause = Readonly<{ cause: RoundCause | null; reason: string | null }>;

/** A run event that starts a worker round. */
export type RoundEvent = Extract<RunEvent, { kind: "round" }>;

/** The pull requests that merged, with their states and when they were read. */
export type MergedPulls = { urls: readonly string[]; states: Readonly<Record<string, PullState>>; now: number };
