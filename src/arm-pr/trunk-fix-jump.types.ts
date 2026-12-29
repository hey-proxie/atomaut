import type { RunRow } from "../trunk/trunk-red.types.ts";
import type { Run } from "./code-host-reads.types.ts";
import type { redStreak } from "./trunk-fix-policy.ts";
import type { JumpResult } from "./trunk-fix-policy.types.ts";

/** A pull request whose queue seat is read: its number, its repository, and the runner it is read through. */
export type PullSeatInput = { number: string; repo: string; run?: Run; };

/** A queue entry read back: its place in the merge queue and its state. */
export type QueueEntry = { position: number; state: string; };

/** A queue entry judged by its place, where the state is optional. */
export type QueueEntryPosition = { position: number; state?: string; };

/** The seat a pull request holds read back from the code host, with its queue entry if it is queued. */
export type QueueSeat = { id: string; headRefOid: string; mergeStateStatus: string; mergeQueueEntry: QueueEntry | null; };

/** A seat reading: the seat that was read, or the failed result when the read itself threw. */
export type SeatReading = { kind: "seat"; seat: QueueSeat; } | { kind: "failed"; result: JumpResult; };

/** A queue entry whose front position is checked; a missing position is not the front. */
export type FrontReading = { position?: unknown; };

/** The input of the red-streak read on main: the repository, the shas, the runner, and the failure line. */
export type RedStreakInput = { repo: string; shas: string[]; run?: Run; error: (line: string) => void; };

/** The input of one pass over the trunk runs' pages, which also collects the runs into `runs`. */
export type RedStreakPagesInput = RedStreakInput & { runs: RunRow[]; };

/** The repository, shas and runs a red streak is read from, without the failure line. */
export type RedStreakRuns = { repo: string; shas: string[]; run?: Run; runs: RunRow[]; };

/** One page of the trunk runs a red streak is read from. */
export type RedStreakPage = RedStreakRuns & { page: number; };

/** The red streak one page of trunk runs yields, and whether it ends the read. */
export type StreakPageReading = { streak: ReturnType<typeof redStreak>; };
