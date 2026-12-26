import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from "node:child_process";
import type { gapBetween } from "./shadow-window/gap-reading.ts";
import type { buildRecord } from "./shadow-window-program.ts";

/** The files one tick reads and writes: the copy the candidate reads, the diff record, and the candidate's module. */
export type RecordedJob = { copyDir: string; recordPath: string; candidate: string; };

/** A job that also names the live state directory it reads from, which defaults to the real one. */
export type LiveJob = RecordedJob & { liveDir?: string; };

/** The job of one invocation, which may name the systemd unit that runs it on a timer. */
export type InvokeJob = LiveJob & { timerUnit?: string; };

/** Reads a checkout's HEAD commit, or null when it cannot be read. */
export type HeadReader = (root: string) => string | null;

/** The inputs of `armWindow`. */
export type ArmWindowInput = LiveJob & { toolRoot?: string; now?: Date; headOf?: HeadReader; };

/** The directories and the record that the arming and the tick refuse to share with the live state. */
export type WindowPaths = { liveDir: string; copyDir: string; recordPath: string; };

/** The inputs the arming checks take, with every path resolved. */
export type ArmCheck = WindowPaths & { candidate: string; toolRoot: string; head: HeadReader; };

/** The HEAD commits of the candidate's checkout and of this tool's. */
export type CommitPair = { candidate: string; tool: string; };

/** The result of the arming checks: how many files the closure has, and the commits it was armed at. */
export type ArmChecked = { files: number; commits: CommitPair; };

/** The inputs that make the window marker. */
export type MarkerInput = { now: Date; candidate: string; toolRoot: string; commits: CommitPair; };

/** The inputs that write the window marker into the live directory. */
export type MarkerWrite = { liveDir: string; marker: object; };

/** The inputs that read the HEAD commits the arming names. */
export type CommitsCheck = { candidate: string; toolRoot: string; head: HeadReader; };

/** The candidate and the tool root whose import closures are compared. */
export type ClosureCheck = { candidate: string; toolRoot: string; };

/** The result of the closure comparison: how many files it has, and the ones that differ or are absent. */
export type ClosureReport = { files: number; differing: string[]; };

/** One tick's inputs: the job, the time it is stamped with, and the windowed run's fields when it is one. */
export type TickInput = LiveJob & { now?: Date; windowed?: WindowedRun; spawn?: CandidateSpawn; };

/** The windowed run's fields: the host's boot id and the window's T0 in milliseconds. */
export type WindowedRun = { bootId: string | null; t0Ms: number; };

/** The result of one tick: whether it recorded a row or had nothing to record, and the row when it did. */
export type TickOutcome = { status: "QUIET" | "RECORDED"; record?: TickRecord; };

/** The tick file the next recording reads: its UTC milliseconds and its path. */
export type TickFile = { tickMs: number; path: string; };

/** The last recorded tick, as the record gives it. */
export type LastTick = { tickMs: number; bootId: string | null; };

/** The inputs that record one tick. */
export type RecordTickInput = RecordedJob & { liveDir: string; now: Date; windowed: WindowedRun | undefined; last: LastTick | null; next: TickFile; spawn: CandidateSpawn; };

/** The inputs that run the candidate over one tick. */
export type RunTickInput = Pick<RecordTickInput, "copyDir" | "candidate" | "last" | "now" | "windowed" | "spawn"> & { next: TickFile; };

/** The result of one candidate run: its exit, its orders, and what went wrong. */
export type CandidateAnswer = { exit: number | null; orders: any[] | null; error: string | null; };

/** The inputs of one candidate run: its module, the arguments of the tick, and the copy it may read. */
export type CandidateRun = { module: string; args: unknown; copyDir: string; spawn?: CandidateSpawn; };

/** What the runner asks of `spawnSync` to run the candidate's child: a test hands one that answers in its own process. */
export type CandidateSpawn = (file: string, arguments_: string[], options: SpawnSyncOptionsWithStringEncoding) => Pick<SpawnSyncReturns<string>, "status" | "stdout" | "stderr" | "signal" | "error">;

/** The inputs that make the record of one tick. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the record file holds both facts: a plain tick leaves `bootId` out (buildRecord, shadow-window-program.ts) and a windowed tick whose boot id cannot be read (currentBootId returns null) writes null; old files hold both.
export type BuildRecordInput = { tickMs: number; tick: number | null; live: any[]; candidate: CandidateAnswer; gapBefore: GapBefore; now: Date; bootId?: string | null; };

/** The gap of ticks missing before one tick, or null when none can be told. */
export type GapBefore = ReturnType<typeof gapBetween>;

/** The inputs that find the next tick file to read. */
export type NextTickInput = { liveDir: string; after: number | null; notBefore?: number; };

/** The inputs that empty the copy and refill it from the live directory. */
export type CopyRefresh = { liveDir: string; copyDir: string; };

/** The inputs of one windowed tick, with the time window and the systemd unit it stops by. */
export type WindowTickInput = LiveJob & { timerUnit: string; now?: Date; bootId?: string; disableTimer?: (unit: string) => void; };

/** The result of one windowed tick. */
export type WindowOutcome = { status: "NOT-OPEN" | "ENDED" | "STOPPED" | "QUIET" | "RECORDED"; cause?: string; record?: TickRecord; ticks?: number; };

/** The inputs that end the window by its unit. */
export type EndedWindow = { liveDir: string; timerUnit: string; disableTimer: (unit: string) => void; ended: { cause: string; ticks: number; }; };

/** The result of a window that had already ended. */
export type EndedOutcome = { status: "ENDED"; cause: string; ticks: number; };

/** The result of a window this run stopped. */
export type StoppedOutcome = { status: "STOPPED"; cause: string; ticks: number; };

/** The inputs of one windowed tick that has not stopped yet. */
export type TickUnlessStopped = RecordedJob & { liveDir: string; now: Date; bootId: string | null; timerUnit: string; disableTimer: (unit: string) => void; t0Ms: number; };

/** The inputs that record a refusal in the diff record. */
export type RefusalRow = { recordPath: string; now: Date | undefined; cause: string; };

/** The inputs that stop the window: why, how many ticks it has, and where the stop is recorded. */
export type StopWindowInput = { cause: "count" | "wall-clock"; ticks: number; recordPath: string; liveDir: string; timerUnit: string; now: Date; disableTimer: (unit: string) => void; };

/** The record of one tick, as it is appended to the diff record. */
export type TickRecord = ReturnType<typeof buildRecord>;

/** The outcome of a tick that recorded a row. */
export type RecordedOutcome = { status: "RECORDED"; record: TickRecord; };

/** What one tick's candidate run produced for the record, and the gap before the tick. */
export type TickRun = { record: TickRecord; gapBefore: GapBefore; };

/** A tick's inputs with the windowed run's fields, as a refusal of the tick is recorded with them. */
export type RefusableTick = TickInput & { bootId: string | null; t0Ms: number; };
