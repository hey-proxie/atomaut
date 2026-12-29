import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";

/** Lets work a test holds end. */
export type Release = () => void;

/** Whether the state a test waits for is there. */
export type Reached = () => boolean;

/** What names the work it has under way, as a pool does. */
export type Named = Readonly<{ workNames: () => string[] }>;

/** What a test does while work is held. */
export type WhileHeld<T> = () => T | Promise<T>;

/** A gate a test shuts on one call, and what runs as the held call goes on. */
export type GateState = { isShut: boolean; after: () => void };

/** A {@link GateState}, what opens it, and when a call has reached it and when the held call has ended. */
export type Gate = Readonly<{
  state: GateState;
  open: Release;
  reached: Promise<void>;
  finished: Promise<void>;
  through: <T>(call: WhileHeld<T>) => Promise<T>;
}>;

/** The tracker a case reads: it has every operation a case holds. */
export type SettlingSource = Offering<TicketSource, "complete" | "moveToWorkingState" | "restoreState" | "stateTypes">;

/** The dependencies a case holds, made from the fixture and the tracker it reads. */
export type Held = (made: ReturnType<typeof poolFixture>, source: SettlingSource) => Partial<PoolDependencies>;

/** What a case leaves behind for the one that follows it. */
export type Left = Readonly<{ root: string; finished: Promise<void>; names: () => string[] }>;
