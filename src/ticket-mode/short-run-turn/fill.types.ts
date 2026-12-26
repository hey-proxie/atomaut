import type { poolFixture } from "../pool/pool-fixture.ts";
import type { Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";

/** The pool fixture a test is run in. */
export type Fixture = ReturnType<typeof poolFixture>;

/** A new-ticket run a test queues: the writer's run with its id and the time it was queued at. */
export type QueuedRun = Partial<WriterRun> & Readonly<{ id: string; queuedAt: number }>;

/** A stand-off a test sets up: the host's load, a queue change, whether the preflight fails, and how long the round waited. */
export type Standoff = Readonly<{ load?: number; change?: (queue: Queue) => Queue; preflightFails?: boolean; waited?: number }>;

/** What a full board is made with: how many workers it has, and the tickets' settings it is set up with. */
export type FullBoardOptions = Readonly<{ max?: number; tickets?: Record<string, unknown> }>;
