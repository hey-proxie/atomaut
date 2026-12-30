import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Blocker } from "../../plugins/contracts/tracker-records.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { LinkWrite } from "../queue/waits/queue-start-reads.types.ts";
import type { AwaitedWork } from "./index.types.ts";

/** The reads that are out: each ends by itself, and `reading` holds what they are for (`blockers:<key>`, `plan:<key>`), so a run is not read twice at once. */
export type StartReadsState = Readonly<{ pending: Set<Promise<void>>; reading: Set<string> }>;

/** Ends the noting of link writes, answering those noted while it lasted. */
export type LinkWatchEnd = () => readonly LinkWrite[];

/** A read of the blockers of the runs `keys`, answering the keys read. */
export type BlockersReader = (context: PoolContext, keys: readonly string[]) => Promise<string[]>;

/** Frees what a read held while it was out. */
export type Release = () => void;

/** The reads a pass waits for: the blockers and plans due for the runs `keys` and `plans`, whether the remote declares them, and the pass after them. */
export type DueReads = Readonly<{ keys: readonly string[]; plans: readonly Entry[]; remote: boolean; wake: AwaitedWork }>;

/** A read that runs beside a pass: what `reading` holds while it is out, the read itself, and the pass once it has ended. */
export type BesideRead = Readonly<{ held: readonly string[]; read: AwaitedWork; wake: AwaitedWork }>;

/** A test's option for a world of ticket starts: the most runs at once, the runs already known, whether a plan is read, how to download one, and how long a read may take. */
export type WorldOptions = Readonly<{ max?: number; known?: readonly string[]; plan?: boolean; download?: TicketSource["download"]; readMs?: number }>;

/** A test's read of the blockers of the keys it is asked for, as the tracker answers. */
export type BlockerRead = (asked: readonly string[]) => Promise<Map<string, Blocker[]>>;
