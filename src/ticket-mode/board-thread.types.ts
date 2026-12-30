import type { EventSourceRow } from "./change-hints/event-source.types.ts";
import type { HealthFigures } from "./instance-health/health-figures.ts";
import type { HealthView } from "./instance-health/health-route.types.ts";
import type { WaitingAsk } from "./jobserver/index.types.ts";
import type { Queue } from "./queue/queue-entries-and-outcomes.ts";
import type { createBoard } from "./server.ts";
import type { RequestThreadData } from "./thread-messages.ts";
import type { ToBoard, ToRequests } from "./thread-messages.types.ts";

/** The board the board thread reads and routes through: the board `createBoard` made. */
export type ThreadBoard = Pick<ReturnType<typeof createBoard>, "api" | "known" | "store" | "pool" | "update" | "terminalAddress">;

/** The request thread as the board thread holds it: a `Worker`, or a test's stand-in. */
export type RequestThread = Readonly<{
  postMessage: (message: ToRequests) => void;
  on: ((event: "message", listener: (message: ToBoard) => void) => unknown) & ((event: "exit", listener: (code: number) => void) => unknown)
    & ((event: "error", listener: (error: Error) => void) => unknown);
}>;

/** What the board thread is given when it starts: the board, the health view, the request thread's start and the instance's hooks. */
export type BoardThreadDependencies = Readonly<{
  board: ThreadBoard;
  /** The board thread's health: its loop and the spawns that held it. */
  health: () => HealthView;
  /** What the request thread starts with, but its snapshot, which is taken as it starts. */
  data: Omit<RequestThreadData, "snapshot">;
  /** The terminal address the reads are given until the board has worked it out: the stored one. */
  terminal: string | null;
  /** Starts a request thread with `data`. */
  start: (data: RequestThreadData) => RequestThread;
  /** Calls `run` every `ms`: `setInterval` unless a test drives it. */
  every?: (run: () => void, ms: number) => unknown;
  now?: () => number;
  /** When this instance started, in ms since the epoch: the age of the figures that have no pass yet. This process's own start unless a test gives one. */
  startedAt?: number;
  /** The asks that wait for a lease, which the cards of their runs say (HEY-306). Absent on a board with no jobserver. */
  budgetWaits?: () => readonly WaitingAsk[];
  /** Each repository's source of change hints (HEY-287), or null before it is known. Absent on a board that starts no source. */
  eventSources?: () => readonly EventSourceRow[] | null;
  /** Said once, when the request thread first listens. */
  listening?: (port: number) => void;
  err?: (line: string) => void;
  /** Ends the instance when the request thread has died too often. */
  exit?: (code: number) => void;
}>;

/** The hooks the board thread runs with: its interval, its clock, and what it says and does at each event. */
export type ThreadHooks = Readonly<{
  repeat: NonNullable<BoardThreadDependencies["every"]>;
  now: Clock;
  listening: (port: number) => void;
  err: LineSink;
  exit: (code: number) => void;
}>;

/** What `startBoardThread` returns: the hook that a queue change calls, and the stop that ends the request thread. */
export type BoardThreadHandle = Readonly<{ queueChanged: () => void; stop: () => Promise<void> }>;

/** Sends a message to the request thread. */
export type RequestSender = (message: ToRequests) => void;

/** Says one line of the instance's output. */
export type LineSink = (line: string) => void;

/** Reads the clock, in ms. */
export type Clock = () => number;

/** Whether a request thread's death may still be followed by a start. */
export type MayRestart = () => boolean;

/** Turns a queue into the queue the request thread is sent, with the budget waits of its runs said. */
export type QueueCard = (queue: Queue) => Queue;

/** The health figures read at a time, which a snapshot reuses for a second. */
export type FiguresReading = Readonly<{ at: number; value: HealthFigures | null }>;

/** A snapshot message the board thread posts to the request thread. */
export type SnapshotRequest = Extract<ToRequests, { kind: "snapshot" }>;

/** The answer the board thread gives to a forwarded call. */
export type AnswerRequest = Extract<ToRequests, { kind: "answer" }>;

/** The time the health figures are read at, and when this instance started, both in ms. */
export type FigureTimes = { at: number; startedAt: number };

/** The inputs of a snapshot: the board thread's health view, the time of the snapshot and the rolling health figures. */
export type SnapshotOptions = { health: HealthView; at: number; figures?: HealthFigures };

/** The queue a test reads over the board's routes: its entries and what else the queue route answers. */
export type QueueReply = { entries: { ticket: { key: string } }[]; held: unknown; pulls: unknown; claimWarning: unknown; hostAlerts: unknown };

/** The config a test reads over the board's routes, with the terminal address it names. */
export type ConfigReply = { terminal: string | null };

/** The asks that wait for a lease, as a test gives them to the board thread. */
export type BudgetWaitsReader = () => readonly WaitingAsk[];

/** The change-hint sources of each repository, as a test gives them to the board thread. */
export type EventSourcesReader = () => readonly EventSourceRow[];

/** A callback a test's stand-in interval runs. */
export type Tick = () => void;
