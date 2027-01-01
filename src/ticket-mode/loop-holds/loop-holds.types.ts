import type { ProfileTaker } from "../board-use/board-use.types.ts";

/** The last hour's holds of the board thread: how many there were, the longest, and what was running in it, null when there was none. */
export type LoopHoldFigures = Readonly<{ lastHour: number; longestMs: number; longestIn: string | null }>;

/** One hold: how long the thread was held, in ms, and what was running. */
export type Hold = Readonly<{ ms: number; running: string }>;

/** A hold as the record keeps it, with when it ended, in ms since the epoch. */
export type KeptHold = Hold & Readonly<{ at: number }>;

/** The last hour's holds. `figures` answers nothing until a watcher watches, so that a board nothing watches is never taken for one with no hold. */
export type HoldRecord = Readonly<{ watch: () => void; add: (hold: Hold) => void; figures: () => LoopHoldFigures | undefined; heldByCall: () => readonly HeldByCall[] }>;

/** The longest hold of one call in the last hour, in ms, and the call, as `execFile at src/a.ts:117`. */
export type HeldByCall = Readonly<{ heldBy: string; ms: number }>;

/** One node of a CPU profile: a function, as the stack held it. */
export type ProfileNode = Readonly<{ id: number; callFrame: Readonly<{ functionName: string; url: string; lineNumber: number }>; children?: readonly number[] }>;

/** A CPU profile as `node:inspector` gives it. Times are in µs. */
export type CpuProfile = Readonly<{ nodes: readonly ProfileNode[]; startTime: number; endTime: number; samples?: readonly number[]; timeDeltas?: readonly number[] }>;

/** A stretch of a profile, in its own µs. */
export type ProfileStretch = Readonly<{ from: number; to: number }>;

/** A sampled stack as it is named: the call, and up to three frames of ours, nearest first. */
export type NamedStack = Readonly<{ call: string; frames: string }>;

/** Takes the thread's CPU profile. */
export type Sampler = Readonly<{ start: () => Promise<void>; stop: () => Promise<CpuProfile> }>;

/** The thread's processor time so far, in µs. */
export type ThreadCpu = Readonly<{ user: number; system: number }>;

/** A look at the thread: when, and how much processor time it had used. */
export type Look = Readonly<{ at: number; cpu: ThreadCpu }>;

/** A clock, in ms. */
export type Clock = () => number;

/** What a repeated look runs. */
export type Tick = () => Promise<void>;

/** Ends a repeated look. */
export type StopTicks = () => void;

/** The inputs of the watcher, all of which a test can give. */
export type WatcherDependencies = Readonly<{
  name: string;
  record: HoldRecord;
  sampler?: Sampler;
  now?: Clock;
  wall?: Clock;
  cpu?: CpuReader;
  repeat?: (run: Tick, ms: number) => StopTicks;
  err?: (line: string) => void;
  root?: string;
  /** Takes each profile the watcher ends (HEY-677). */
  tally?: ProfileTaker;
}>;

/** Reads the thread's processor time. */
export type CpuReader = () => ThreadCpu;

/** The watcher's inputs, with the defaults filled in. */
export type WatcherParts = Required<WatcherDependencies>;

/** What the watcher returns: `started` settles once the profile runs, and `stop` ends the watching. */
export type HoldWatcher = Readonly<{ started: Promise<void>; stop: StopTicks }>;

/** A held stretch by the watcher's clock, and when its profile was asked for. */
export type HeldStretch = Readonly<{ since: number; until: number; askedAt: number }>;

/** The holds since the last line that had no line of their own. */
export type Unsaid = Readonly<{ count: number; longestMs: number }>;

/** A profile's nodes by id, and each one's parent. */
export type ProfileTree = Readonly<{ byId: ReadonlyMap<number, ProfileNode>; parents: ReadonlyMap<number, ProfileNode> }>;

/** The time of each call, in µs. */
export type CallTimes = ReadonlyMap<string, number>;

/** The time of each call, under the frames of ours it was made from. */
export type TimesByFrames = ReadonlyMap<string, CallTimes>;

/** The time a value stands for. */
export type TimeOf<Value> = (value: Value) => number;

/** One sample's node, and the gap it ends, in the profile's µs. */
export type Gap = Readonly<{ id: number; since: number; until: number }>;
