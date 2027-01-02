import type { PoolContext } from "../pool/pool-context.types.ts";
import type { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** Which of the context's four ways into herdr was asked. */
export type Seam = "herdr" | "herdrAsync" | "herdrCall" | "herdrProbe";

/** One call as recorded: the seam, its time limit, herdr's arguments, and the call's options when it gave any. */
export type Sent = readonly unknown[];

/** What answers a recorded call; a throw is herdr refusing it. */
export type Reply = (commandArguments: readonly string[]) => string;

export type RigOptions = Readonly<{ deps?: Partial<PoolDependencies> }>;

export type Rig = {
  made: ReturnType<typeof poolFixture>;
  context: PoolContext;
  sent: Sent[];
  /** What answers the calls: the fixture's fake herdr until a test sets another. */
  herdr: { reply: Reply };
};

export type Seat = Readonly<Partial<Entry>>;
