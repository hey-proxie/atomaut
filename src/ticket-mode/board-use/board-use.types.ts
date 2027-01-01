import type { ChildProcess } from "node:child_process";

import type { CpuProfile, ProfileNode } from "../loop-holds/loop-holds.types.ts";

/** A kind of thread of the board's process. */
export type ThreadKind = "main" | "v8" | "libuv" | "worker" | "profiler" | "other";

/** One thread as its `stat` file says: when it started, what it is called, and the processor time it has used, in ticks. */
export type ThreadStat = Readonly<{ started: string; name: string; ticks: number }>;

/** What a thread had used at the last read. Its start time tells a new thread from one whose id it took. */
export type Seen = Readonly<{ started: string; ticks: number }>;

/** The ticks counted by kind, and what each thread had used at the last read, by its id. */
export type Counter = { readonly totals: Map<ThreadKind, number>; last: ReadonlyMap<string, Seen> };

/** A listed thread: its id, what was read of it, null when it could not be, and the board's pid. */
export type Listed = Readonly<{ id: string; thread: ThreadStat | null; pid: number }>;

/** Processor time by kind of thread, in seconds since the board started measuring. */
export type ThreadSeconds = Readonly<Partial<Record<ThreadKind, number>>>;

/** What the threads are read through: a directory's names, a file's text, and the board's pid. */
export type ThreadSeams = Readonly<{ list: (directory: string) => Promise<readonly string[]>; read: (path: string) => Promise<string>; pid: number }>;

/** Adds up what each thread used between two reads, and keeps what a thread that ended had used. */
export type ThreadTimes = Readonly<{ look: () => Promise<void>; seconds: () => ThreadSeconds }>;

/** A `gc` performance entry: how long one collection took, in ms, and of which kind. */
export type Collection = Readonly<{ duration: number; detail?: Readonly<{ kind: number }> }>;

/** The seconds of collection by kind, added to one collection at a time. */
export type CollectionTimes = Readonly<{ add: (collection: Collection) => void; seconds: () => Readonly<Record<string, number>> }>;

/** What the diagnostics channel says of a started program. */
export type StartedMessage = Readonly<{ process: ChildProcess }>;

/** A child as the channel's message holds it before and after its file is set. */
export type MadeChild = { spawnfile?: string; spawnargs?: string[] };

/** Whether the board measures, and with what. */
export type Measuring = { threads: ThreadTimes | null };

/** What the board has used and started since it began measuring: every number only grows. */
export type BoardUseReading = Readonly<{ threads: ThreadSeconds; gc: Readonly<Record<string, number>>; programs: Readonly<Record<string, number>> }>;

/** A node of a profile with how often it was sampled. */
export type TallyNode = ProfileNode & Readonly<{ hitCount?: number }>;

/** Takes one CPU profile. */
export type ProfileTaker = (profile: CpuProfile) => void;

/** What one node of a profile took: its own function, the call it is counted as, and the time in µs. */
export type Counted = Readonly<{ own: string; call: string | undefined; time: number }>;

/** What the tally says its line through: the name it starts with, the checkout the frames are placed under, and where it goes. */
export type TallyParts = Readonly<{ name: string; root: string; err: (line: string) => void }>;

/** The profiles counted since the last line, in µs. */
export type TallyTotals = { total: number; idle: number; collecting: number; readonly calls: Map<string, number> };

/** A call with nothing to say back: a collection as `--expose-gc` gives it, or a repeated run. */
export type Collect = () => void;

/** Runs `run` every `ms`. */
export type Repeat = (run: Collect, ms: number) => void;

/** What a test keeps of a repeated run it was asked for. */
export type Repeated = Readonly<{ run: Collect; ms: number }>;
