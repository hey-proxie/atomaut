import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { StateMove } from "../../plugins/contracts/tracker-records.types.ts";
import type { RoundEnd } from "../outcomes/round-end.types.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.ts";

/** The work a settle step does while it holds a run's repository. */
export type HeldWork = () => Promise<void>;

/** How a run ended: its outcome, and the repository it is moved to, if the board moved it. */
export type Ending = Readonly<{ outcome: Outcome; movedTo?: string }>;

/** The session a run's record keeps, when it has one. */
export type SessionRecord = Readonly<{ session?: string }>;

/** The arguments of one member's ending: the pool, the round ends, the session record and how the run ends. */
export type EndedMemberArguments = Readonly<{ context: PoolContext; ends: ReadonlyMap<string, RoundEnd>; record: SessionRecord; ending: Ending & Readonly<{ parks: boolean }> }>;

/** The arguments of what follows a run's ending: its outcome, where it moved, the round ends and its name. */
export type AfterEndingArguments = Readonly<{ outcome: Outcome; movedTo: string | undefined; ends: ReadonlyMap<string, RoundEnd>; name: string }>;

/** A pull request's address, as the run's outcome names it. */
export type PullUrl = { url: string };

/** A pull request read at the end of a run, with what the code host said of it. */
export type ReadPull = PullUrl & { read: PullFeedback };

/** The pull requests read at a run's end, with the outcome they belong to and the run's key. */
export type ReadPullsRecord = Readonly<{ key: string; outcome: Outcome; readable: readonly ReadPull[] }>;

/** The step that puts a ticket back in the state it came from, given its key and the move it made. */
export type RestoreWorking = (key: string, move: StateMove) => Promise<string | null>;
