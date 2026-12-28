import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { FakeTicketSource } from "../../plugins/fakes/tracker.types.ts";
import type { FixtureOptions } from "../pool/pool-fixture.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** A run whose ticket's priority changed, with the tracker's number before and after. */
export type PriorityChange = Readonly<{ key: string; from: number; to: number }>;

/** A queue with its runs moved to the priorities their tickets give, and the changes made. */
export type PriorityResult = Readonly<{ queue: Queue; changes: readonly PriorityChange[] }>;

/** A test's pool: the fixture's `options`, and `wrap`, which changes the tracker the pool is given. */
export type Setup = Readonly<{ options?: FixtureOptions; wrap?: (tracker: FakeTicketSource) => TicketSource }>;

/** A piece of work a test runs while the board's log is watched. */
export type Act = () => Promise<void>;
