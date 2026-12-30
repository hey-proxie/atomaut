import type { QueuePort } from "../converse.types.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import type { createRecorder, selftestDue, sendSelftest } from "./selftest.ts";
import type { readState } from "./selftest-state.ts";
import type { SelftestPaths, SelftestState } from "./selftest-state.types.ts";

/** One stage of the chairman's path as the self-test judges it: `ok` true or false, or null when the stage was not reached. */
export type Stage = { name: string; ok: boolean | null; note: string };

/** The ports and output a self-test run is given, each optional, the real one when left out. */
export type CommandDependencies = {
  env?: Readonly<Record<string, string | undefined>>; home?: string; now?: () => number; out?: (line: string) => void; err?: (line: string) => void; sleep?: (ms: number) => Promise<void>;
  queue?: QueuePort;
  agents?: SeatRoster;
};

/** One seat as the roster reports it: its label, and its status. */
export type SeatStatus = { label: string; status: string; };

/** Returns the seats and their statuses, or null when the roster cannot be read. */
export type SeatRoster = () => SeatStatus[] | null;

/** The options a self-test send is given, each optional. */
export type SelftestOptions = { env?: Readonly<Record<string, string | undefined>>; home?: string; now?: () => number; queue?: QueuePort; queuePath?: string; agents?: SeatRoster; recorder?: ReturnType<typeof createRecorder>; };

/** A message the recording provider took, with the ref it was given. */
export type RecordedMessage = { messageRef: string; text: string; replyTo?: string; };

/** The parts of a synthetic update: its id, its words, and when it was sent. */
export type SyntheticUpdateParts = { updateId: number; text: string; at: number; };

/** The options judging a reading waits with, each optional. */
export type JudgeWaitingOptions = { now?: () => number; sleep?: (ms: number) => Promise<void>; boundMs?: number; };

/** The verdict of a judged reading: its result, the stage that failed, what the judge says, and every stage. */
export type Judgement = { result: "pass" | "degraded" | "red" | "pending"; stage: string | null; detail: string; stages: Stage[]; degraded: boolean; };

/** The result of a tick: the lines it prints, and the report `ceo` is owed when there is one. */
export type TickOutcome = { lines: string[]; report: string | null; };

/** Where a queue is read from: the port, and the file it is read from when it is not the port's default. */
export type QueueLocation = { queue: QueuePort; queuePath?: string; };

/** Compares the release a run last passed at with the current one, and names the files that changed between them. */
export type ChangedFilesSeam = (lastPassed: string, current: string) => string[] | null;

/** The options a tick decides whether to run with: the release, the clock and the ports. */
export type TickOptions = { env?: Readonly<Record<string, string | undefined>>; home?: string; now?: () => number; current: string | null; changedFiles?: ChangedFilesSeam; queue?: QueuePort; queuePath?: string; agents?: SeatRoster; recorder?: ReturnType<typeof createRecorder>; };

/** What the tick needs to decide whether a run is due. */
export type DueInput = { state: ReturnType<typeof readState>; current: string | null; changedFiles: ChangedFilesSeam | undefined; at: number; };

/** What the tick knows when it skips a run. */
export type SkipRunInput = { path: string; state: SelftestState; current: string | null; due: ReturnType<typeof selftestDue>; };

/** What the tick knows when it settles a run that was sent. */
export type SettleSentInput = { paths: SelftestPaths; state: SelftestState; current: string; at: number; reading: SelftestReading; reason: string; };

/** The reading a self-test send returns, before it is judged. */
export type SelftestReading = Awaited<ReturnType<typeof sendSelftest>>;

/** The outcome of a judged verdict, as the finish step reads it. */
export type VerdictSummary = { result: string; stage: string | null; detail: string; };

/** What the finish step is given: the files, the state, the verdict and the update it was for. */
export type FinishInput = { paths: SelftestPaths; state: SelftestState; current: string; verdict: VerdictSummary; at: number; updateId: number; lead: string; };

/** What the state is updated with after a run: the release it was for, its verdict, and when it finished. */
export type AfterRunInput = { version: string; verdict: VerdictSummary; at: number; };

/** The result of a state update after a run: the new state, and the report owed when there is one. */
export type AfterRunOutcome = { state: SelftestState; report: string | null; };

/** What a pending run is settled with: where it writes, its state, and the clock and queue it is read with. */
export type SettlePendingInput = { paths: SelftestPaths; state: SelftestState; at: number; queue?: QueuePort; queuePath?: string; };

/** The inputs of the decision whether a run is due: the release state and the clock. */
export type DueQuery = { lastPassed: string | null; current: string | null; changedFiles: readonly string[] | null; pending: boolean; lastAttemptAt: number | null; now: number; };

/** Whether a run is due: whether to run, whether the answer cannot change for this version, and why. */
export type DueDecision = { run: boolean; settled: boolean; reason: string; };


export type WaitedJudgement = Judgement & { waitedMs: number; };

/** The options a fake queue port is built with: whether it lies, saying it queued what it did not. */
export type FakePortOptions = { lies?: boolean; };

/** A message a fake seat was typed into: its label, and the text typed. */
export type TypedLine = { label: string; text: string; };

/** A seat, known by its label. */
export type SeatLabel = { label: string; };

/** The outcome of loading the project declaration at import: the module, or the reason it could not load. */
export type QueueLoad = { module?: unknown; reason?: string; };

/** An update in the shape of Telegram's `getUpdates` entry, as the self-test makes one. */
export type SyntheticUpdate = {
  update_id: number;
  message: { message_id: number; from: { id: number; is_bot: boolean; first_name: string }; chat: { id: number; type: string }; date: number; text: string };
};

/** What the seat stage reads of the ledger line `converse` wrote. */
export type SeatLine = Pick<LedgerLine, "delivery" | "handoff" | "taker">;
