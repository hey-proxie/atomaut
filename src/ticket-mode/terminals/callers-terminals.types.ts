import type { PoolContext } from "../pool/pool-context.types.ts";
import type { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ListedAgent, Occupant } from "./index.types.ts";
import type { TerminalsFixture } from "./terminals-fixture.types.ts";

/** What the recording terminals answer, and the dependencies the context is built with. */
export type RigOptions = Readonly<{ deps?: Partial<PoolDependencies>; listed?: readonly ListedAgent[]; occupants?: readonly Occupant[]; sessions?: ReadonlyMap<string, string>; screen?: string }>;

export type Rig = {
  made: ReturnType<typeof poolFixture>;
  context: PoolContext;
  double: TerminalsFixture;
  /** Each operation asked of the terminals: its name and what it was given. */
  asked: unknown[][];
  /** The command lines that reached herdr. */
  herdr: string[][];
};

export type Seat = Readonly<Partial<Entry>>;
