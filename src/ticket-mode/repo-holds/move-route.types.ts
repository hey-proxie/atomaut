import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Entry,Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Connection } from "../remote-access/connections.ts";
import type { ForwardAnswer } from "../remote-access/remote-proxy.types.ts";
import type { Refiled } from "./move-record.types.ts";
import type { OwningBoardDependencies } from "./owning-board.types.ts";

/** What the route acts on: the queue, the tracker, the clock, the pool's Remove, Dismiss and hold on starts, the pool's wake, the owning board, and the state directory. */
export type MoveRouteDependencies = Readonly<{
  store: { get: () => Queue; set: (next: Queue) => void };
  source: TicketSource;
  now: () => number;
  remove: (key: string) => Promise<void>;
  dismiss: (key: string) => Promise<void>;
  wake: () => void;
  /** Keeps the pool from starting a run of `key` until the answer is called. */
  holdStart: (key: string) => () => void;
  stateDir: string;
  owning: OwningBoardDependencies;
}>;

/** A request as the route is given it. */
export type MoveRequest = Readonly<{ method: string; path: string; body: Readonly<Record<string, unknown>> }>;

/** A move under way: what it acts on, the key, the request's body and the ticket already filed elsewhere. */
export type Move = Readonly<{ deps: MoveRouteDependencies; key: string; body: MoveRequest["body"]; filed: Refiled }>;

/** A move before its ticket is filed elsewhere. */
export type Asked = Omit<Move, "filed">;

/** One step that closes the ticket here: its name in the answer, what it does, and for the state step the state it leaves the ticket in. */
export type Step = Readonly<{ name: string; run: () => Promise<unknown>; state?: string }>;

/** The steps that were done, and why the first that failed did. */
export type Ran = Readonly<{ done: readonly string[]; failed?: string }>;

/** What a test changes of its board: the run (null for none), the ticket's text, the connections, what the owning board answers, operations of the tracker, and the pool's Remove. */
export type MoveBoardOptions = Readonly<{ entry?: Entry; noEntry?: boolean; publish?: boolean; unheld?: boolean; description?: string; connections?: readonly Connection[]; answer?: () => Promise<ForwardAnswer>; over?: Partial<TicketSource>; remove?: MoveRouteDependencies["remove"] }>;

/** The answer of a move that filed its ticket, as a test reads it. */
export type FiledAnswer = Readonly<{ filed: unknown }>;

/** What a test runs while its configuration names the fake owning board. */
export type WhileConnected = () => Promise<void>;
