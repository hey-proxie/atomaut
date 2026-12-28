import type { Blocker, Ticket } from "../../plugins/contracts/tracker-records.types.ts";

/** What the sweep has seen, by ticket key, each with the time (ms) it was first seen so: with an open blocker, and with all its blockers done and on no queue. */
export type Seen = Readonly<{ blocked: Readonly<Record<string, number>>; idle: Readonly<Record<string, number>> }>;

/** A ticket the tracker listed with the tickets that block it. */
export type Listed = Readonly<{ ticket: Ticket; blockers: readonly Blocker[] }>;

/** What one reading decides: what is seen now, and the tickets to queue. */
export type Reading = Readonly<{ seen: Seen; toQueue: readonly string[] }>;

/** What a reading reads from the tracker: the tickets it listed with their blockers, the keys of those on the board, and the instance's ticket label. */
export type Tracker = Readonly<{ listed: readonly Listed[]; onBoard: ReadonlySet<string>; label: string }>;

/** Where one followed ticket stands: since when it has been blocked, and since when idle, and whether it is to be queued. A ticket seen blocked keeps that mark until it is queued, so one the board could not queue yet is tried again at the next reading. */
export type Standing = Readonly<{ key: string; blocked?: number; idle?: number; toQueue: boolean }>;

/** A time (ms) of a standing, or none when the standing has none of it. */
export type StandingTime = (standing: Standing) => number | undefined;

/** A ticket that has been idle for too long: its key, and the time (ms) it was first seen so. */
export type IdleTicket = Readonly<{ key: string; since: number }>;
