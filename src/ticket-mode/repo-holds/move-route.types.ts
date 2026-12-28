import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Answer } from "../board-routes/index.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Connection } from "../remote-access/connections.ts";
import type { ConnectionsRead } from "../remote-access/connections.types.ts";
import type { ForwardAnswer } from "../remote-access/remote-proxy.types.ts";
import type { Refiled } from "./move-record.types.ts";
import type { ElsewhereFiling, OwningBoardDependencies } from "./owning-board.types.ts";
import type { Elsewhere } from "./repository-owner.types.ts";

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

/** Why nothing was filed, and the status it is answered with. */
export type Refused = Readonly<{ status: number; error: string }>;

/** One step that closes the ticket here: its name in the answer, what it does, and for the state step the state it leaves the ticket in. */
export type Step = Readonly<{ name: string; run: () => Promise<unknown>; state?: string }>;

/** The steps that were done, and why the first that failed did. */
export type Ran = Readonly<{ done: readonly string[]; failed?: string }>;

/** What the run and the tracker say of a ticket's repository: its run, its text and the connections. */
export type Told = Readonly<{ entry: Entry | undefined; ticket: Ticket; read: ConnectionsRead }>;

/** What is sent to the owning board: the repository, the ticket as the tracker holds it, and the connection that names that board. */
export type Copy = Readonly<{ target: Elsewhere; ticket: Ticket; board: string }>;

/** The move the route answers with, as one call that writes the ticket's steps. */
export type MoveAction = () => Promise<Answer>;

/** The repository the owning board is asked about, and the ticket it is filed as. */
export type OwnerSend = Readonly<{ movedTo: string; filing: ElsewhereFiling }>;

/** What a test changes of its board: the run (null for none), the ticket's text, the connections, what the owning board answers, operations of the tracker, and the pool's Remove. */
export type MoveBoardOptions = Readonly<{ entry?: Entry; noEntry?: boolean; publish?: boolean; unheld?: boolean; description?: string; connections?: readonly Connection[]; answer?: () => Promise<ForwardAnswer>; over?: Partial<TicketSource>; remove?: MoveRouteDependencies["remove"] }>;

/** The answer of a move that filed its ticket, as a test reads it. */
export type FiledAnswer = Readonly<{ filed: unknown }>;

/** What a test runs while its configuration names the fake owning board. */
export type WhileConnected = () => Promise<void>;
