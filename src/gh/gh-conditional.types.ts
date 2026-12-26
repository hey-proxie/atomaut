import type { Ask, Validators } from "../trace/github-reads/conditional-github-reads.types.ts";

/** Whether a path is there: the test the marker file's presence is read by. */
export type ExistsCheck = (path: string) => boolean;

/** The inputs of `conditionalGate`: the kept validators, the GET to make, and the time the kept answers are read against. */
export type ConditionalGateInput = { held: Validators; ask: Ask; now: number; };

/** What a tick has seen of one open pull request: its number, the head it was read at and the `updatedAt` it carried. */
export type PullHead = { number: number; headRefOid: string; updatedAt: string; };

/** What a tick has seen of each open pull request: the head it was read at and the `updatedAt` it carried. */
export type Seen = Map<number, { headRefOid: string; updatedAt: string; }>;

/** The tick's GraphQL points: the total spent, the cap they were spent against, and the points spent on each cause. */
export type BudgetSummary = { total: number; cap: number; byCause: Record<string, number>; };

/** The options of `budgetOf`: the most points the tick may spend. */
export type BudgetOptions = { cap?: number; };

/** One charge against a tick's budget: the cap, the cause the points are charged to, and the points. */
export type ChargeInput = { cap: number; cause: string; points: number; };

/** A `gh` runner: makes one call with its arguments, from an optional repository, and gives back its output. */
export type GhRun = (arguments_: string[], repository?: string) => string;

/** One call of a batch, with the `gh` arguments it was made with. */
export type BatchCall = { args: string[]; };

/** The functions a batch is sent through: the one that sends the calls, and the one that answers a refused call from its message. */
export type BatchOptions<T, A> = { send: (sent: T[]) => A[]; refused: (message: string) => A; };

/** A test's stand-in for a function that takes no arguments and gives back a value. */
export type Thunk<T> = () => T;

/** Puts the real stream back, after a test has redirected it. */
export type Restore = () => void;

/** What `capturingStderr` gives back: the result of the body, and what was written to stderr while it ran. */
export type Captured<T> = { result: T; said: string };

/** The body a test runs inside a fresh store directory, given the directory's path. */
export type StoreBody<T> = (directory: string) => T;

/** One pull request the fake GitHub holds: its number, the head it is at, when it was last updated, and whether a check is still running. */
export type FakePull = { number: number; sha: string; updated: string; running?: boolean; };

/** One GET the fake GitHub was asked: its path, and the ETag the request carried. */
export type AskedGet = { path: string; etag: string | null; };
