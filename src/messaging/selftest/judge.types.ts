import type { QueuePort } from "../converse.types.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import type { sendSelftest } from "./send.ts";

/** One stage of the chairman's path as the self-test judges it: `ok` true or false, or null when the stage was not reached. */
export type Stage = { name: string; ok: boolean | null; note: string };

/** The options judging a reading waits with, each optional. */
export type JudgeWaitingOptions = { now?: () => number; sleep?: (ms: number) => Promise<void>; boundMs?: number; };

/** The verdict of a judged reading: its result, the stage that failed, what the judge says, and every stage. */
export type Judgement = { result: "pass" | "degraded" | "red" | "pending"; stage: string | null; detail: string; stages: Stage[]; degraded: boolean; };

/** Where a queue is read from: the port, and the file it is read from when it is not the port's default. */
export type QueueLocation = { queue: QueuePort; queuePath?: string; };

/** The reading a self-test send returns, before it is judged. */
export type SelftestReading = Awaited<ReturnType<typeof sendSelftest>>;

export type WaitedJudgement = Judgement & { waitedMs: number; };

/** What the seat stage reads of the ledger line `converse` wrote. */
export type SeatLine = Pick<LedgerLine, "delivery" | "handoff" | "taker">;
