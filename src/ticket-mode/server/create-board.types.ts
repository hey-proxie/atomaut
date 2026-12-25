import type { QueuedWritten } from "../pool/pool-seams.types.ts";
import type { QueueAfter } from "../queue/queue-after-writing.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import type { Board, BoardDependencies } from "./board-types.types.ts";

/** Queues the tickets of one request, once they are checked: the board's queued write, which the pool is given. */
export type QueueWritten = (keys: readonly string[], after: QueueAfter, isStillWanted: () => boolean) => Promise<QueuedWritten>;

/** What `queueTicketsOf` is made from: the settings, the store, the choice file, the clock, the waker and whether plans are on. */
export type QueueTicketsGiven = Readonly<{ settings: TicketSettings; store: Board["store"]; choicePath: string; now: () => number; wake: () => void; plans: boolean }>;

/** What `planFirstOf` is made from: whether plans are on, the settings and the choice file. */
export type PlanFirstGiven = Readonly<{ plans: boolean; settings: TicketSettings; choicePath: string }>;

/** What `keeperOf` is made from: the queue file, the write limits, the clock and the route to run. */
export type KeeperGiven = Readonly<{ queuePath: string; limits: BoardDependencies["writeLimits"]; now: () => number; run: (path: string, body: Json) => Promise<[number, unknown]> }>;

/** What `queueWrittenOf` is made from: the board, the keys, the choice and the check that the request is still wanted. */
export type QueueWrittenGiven = Readonly<{ board: Board; keys: readonly string[]; after: QueueAfter; isStillWanted: () => boolean }>;

/** Reads the claimant's name, which is kept once it is read. */
export type ClaimantRead = () => string;

/** Reads the terminal's address, or `null` when there is none. */
export type TerminalAddressRead = () => Promise<string | null>;

/** Says a warning once, and no more. */
export type WarnNow = () => void;

/** Wakes the pool, so it takes another tick. */
export type Wake = () => void;

/** Reads the version a breaking update is moving to, or `null` when there is none. */
export type NextVersionRead = () => string | null;
