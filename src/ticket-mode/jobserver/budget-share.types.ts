import type { Budget } from "./index.types.ts";
import type { JobserverClient } from "./index.types.ts";
import type { Answer } from "./index.types.ts";

/** A refusal of a share, with the reason the board or this machine gives. */
export type Refused = Readonly<{ refused: string }>;

/** A board connection, and the answer it gave to an ask. */
export type Asked = Readonly<{ client: JobserverClient; answer: Answer }>;

/** The board's answer, or why there is none. */
export type Reached = Readonly<{ ok: true; value: Asked }> | Readonly<{ ok: false; why: string }>;

/** How a share is come by from the board's reach, and how a short host says it waits. */
export type ShareReach = Readonly<{ reached: Reached; tell: (why: string) => void }>;

/** The attempts at a board that has not answered: when the first one was made, and how many there are with the one under way. */
export type Outage = Readonly<{ since: number; tried: number }>;

/** One ask of the board: its answer (`done`), or the outage to wait out before the board is asked again (`again`). */
export type BoardTurn = Readonly<{ kind: "done"; reached: Reached } | { kind: "again"; outage: Outage }>;

/** What this machine's estimate is used with: its `budget`, and `why` the board's is not. */
export type Estimate = Readonly<{ budget: Budget; why: string }>;

/** A callback that runs when the board is found to say that an ask waits. */
export type OnWaiting = () => void;

/** The jobs and memory that a share of this machine gets. */
export type JobsAndMemory = Readonly<{ jobs: number; memoryBytes: number }>;

/** A function that does something with a jobserver connection, and answers with `T`. */
export type ClientAct<T> = (client: JobserverClient) => Promise<T>;
