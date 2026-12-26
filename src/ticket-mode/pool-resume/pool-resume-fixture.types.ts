import type { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";

/** The fixture the pool tests are built on, as `poolFixture` makes it. */
export type Fixture = ReturnType<typeof poolFixture>;

/** The pool a fixture restarts, as its `restart` makes it. */
export type Pool = ReturnType<Fixture["restart"]>;

/** The refusal switch of the fake herdr: the reason it refuses with, and how many prompts it refused. */
export type Refusing = { reason: string | null; tried: number };

/** What a test does to the fixture's herdr before the first pass. */
export type HerdrSetup = (herdr: Fixture["herdr"]) => void;

/** What starting the live runs is given: their keys, the pool's dependencies and the herdr setup. */
export type StartLiveGiven = { keys: readonly string[]; deps: Partial<PoolDependencies>; beforeStart: HerdrSetup };

/** A clock read, in milliseconds. */
export type Clock = () => number;

/** A clock moved forward by some milliseconds. */
export type MoveClock = (ms: number) => void;
