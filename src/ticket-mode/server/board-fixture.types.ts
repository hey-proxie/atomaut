import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { BoardDependencies, createBoard } from "../server.ts";

/** The options the fixture board is built with: its port, its tickets settings, its dependencies beside the fakes, and its tracker. */
export type BoardFixtureOptions = { port?: number; ticketSettings?: Record<string, unknown>; extra?: Partial<BoardDependencies>; tracker?: TicketSource };

/** A run the fake pool holds: its name, why it is held, and when it was taken. */
export type HeldRun = { name: string; reason: string; since: number; };

/** The run the fake pool holds, or `null` when it holds none. */
export type PoolHold = { now: HeldRun | null };

/** The fake pool's state: the calls it has taken, the run it holds, and the board it answers for. */
export type PoolState = { ticks: string[]; held: PoolHold; made: () => ReturnType<typeof createBoard> };

/** Checks a board, given its base address. */
export type HttpCheck = (base: string) => Promise<void>;

/** The address a listening server is bound to. */
export type ListeningAddress = { port: number };

/** A step that is awaited. */
export type AsyncStep = () => Promise<void>;

/** A step that runs at once. */
export type SyncStep = () => void;

/** How a fixture's pool was asked to dismiss a run. */
export type DismissAsked = Readonly<{ refuseOpenPull?: boolean }>;
