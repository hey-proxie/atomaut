import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import type { poolFixture } from "../pool/pool-fixture.ts";
import type { HerdrEvents } from "./subscription.types.ts";

/** How long after the first event a look starts, and how far apart two looks start at least. */
export type LookTiming = Readonly<{ gatherMs: number; betweenMs: number }>;

/** What a look runs against: the pass it fits around, what a look does, the pass asked for while it ran, and where a failed look is said. */
export type LookSeams = Readonly<{
  pass: { busy: boolean; again: boolean };
  look: () => Promise<void>;
  runPass: () => void;
  log: (line: string) => void;
}>;

/** What a pass is told when herdr's events are back after a drop. */
export type OnReconnect = () => void;

/** What of a pool's dependencies says which events it hears. */
export type Heard = Readonly<{ herdrEvents?: HerdrEvents; lookTiming?: LookTiming; herdr?: unknown; herdrAsync?: unknown; settings: Readonly<{ herdrSession: string }> }>;

/** A run of the look test that holds its start until the test releases it. */
export type HeldStart = { release?: () => void; hold: boolean };

/** A test's change to the pool's dependencies, made from the pool's fixture. */
export type Over = (fixture: ReturnType<typeof poolFixture>) => Partial<PoolDependencies>;
