import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import type { PoolContext } from "../../pool/pool-context.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** A finding a replayed run writes, as the test states it. */
export type Written = Readonly<{ title: string; description: string; escalation?: string }>;

/** The fake tracker a replay is built over. */
export type Tracker = ReturnType<typeof createFakeTracker>;

/** Changes the fake tracker of a replay, by wrapping its reads and writes. */
export type BoardOver = (tracker: Tracker) => Partial<TicketSource>;

/** What a replay works on: the board's state, its clock and the runs on it. */
export type Board = Readonly<{ ctx: PoolContext; stateDir: string; entries: Entry[]; clock: { ms: number }; said: string[] }>;
