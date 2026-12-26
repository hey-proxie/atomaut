import type { FakePull } from "../../plugins/fakes/code-host.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import type { followBoard } from "./fixture.ts";

/** What a route answers, as the tests read it. */
export type Said = Readonly<{ said?: string; error?: string; pulls?: readonly Readonly<{ state: string }>[] }>;

/** The options of a board of the followed pulls: the pull request it lays on the board, and the pool's dependencies it replaces. */
export type FollowBoardOptions = Partial<FakePull> & Readonly<{ dependencies?: Partial<PoolDependencies> }>;

/** The run of a board a test is given: the board `followBoard` built. */
export type FollowedRun = Awaited<ReturnType<typeof followBoard>>;

/** The clock a board reads, as a function of the time. */
export type ClockReader = () => number;
