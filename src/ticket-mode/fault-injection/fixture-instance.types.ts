import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";
import type { createPool, QueueStore } from "../pool/pool.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { FaultyHerdr } from "./fault-herdr.ts";

/**
 * A tracker the fixture's board reads in place of the contract's in-memory fake: the block the throwaway host file names it by, the source built from that block once the host file is read back,
 * and how the code host's links to its tickets are written, as GitHub writes them when a pull request is opened or merged.
 */
export type FixtureTracker = Readonly<{
  block: Readonly<Record<string, unknown>>;
  build: (settings: TicketSettings) => TicketSource;
  linkPull: (key: string, url: string, state: PullState) => void;
}>;

/**
 * What a scenario's fixture is made with: the tickets its scripted workers serve, how many runs may go at once, and the tracker. With the default tracker every key is queued from the start; with another one the queue
 * starts empty, and the test queues the tickets it read from that tracker (`enqueue`), as the board's Queue does.
 */
export type FixtureOptions = Readonly<{ keys: readonly string[]; max?: number; tracker?: FixtureTracker }>;

/** The queue file, held in memory: every instance of the fixture reads it, and the running one writes it. */
export type QueueHold = { current: Queue };

/** The fixture's clock, which only a pass moves. */
export type Clock = { now: number };

/** What the scripted workers work with: their ticket keys, settings, herdr, clock and the queue file held in memory. */
export type WorkersInput = { keys: readonly string[]; settings: TicketSettings; herdr: FaultyHerdr; clock: Clock; hold: QueueHold };

/** What each instance of the board is made with: the queue file, the pool's dependencies, the herdr it shares and its throwaway directory. */
export type InstanceSetup = { queueFile: QueueStore; deps: PoolDependencies; herdr: FaultyHerdr; dir: string };

/** One pass of the fixture: it advances the clock by `ms` (none by default) and runs the board's pass within it. */
export type FixturePass = (ms?: number) => Promise<void>;

/** A sweep that runs when it is due. */
export type SweepWhenDue = () => Promise<void>;

/** The running instance's pool, read when it is needed. */
export type PoolAccessor = () => ReturnType<typeof createPool>;

/** A fake code host whose reruns can be taken away, as a host that cannot rerun runs is. */
export type CodeHostWithRerunRuns = { rerunRuns?: unknown };

/** What the throwaway host file is written as: the ticket settings it is read back to, and where it is. */
export type ThrowawaySettings = Readonly<{ settings: TicketSettings; hostPath: string }>;

/** The providers block of a host file's tickets. */
export type TicketProviders = { providers: Record<string, unknown> };

/** A builder of a part of the fixture, which may throw. */
export type FixturePartBuilder<T> = () => T;

/** The checks a test runs on a fixture instance: a plain body. */
export type FixtureBody = () => void;

/** The checks a test runs on a fixture instance: an async body. */
export type AsyncFixtureBody = () => Promise<void>;
