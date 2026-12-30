import type { HostSample, ScopeSample } from "../sample.types.ts";
import type { CgroupCpu } from "./lease-trees.types.ts";

/** One finished scope or run: the memory it took, the cores it used on average, and when it was gone. `jobs` is how many jobs a command's lease held, so its memory can be shared out for each (HEY-246); a peak from an earlier release has none. `whole` marks one recorded since a command is read by its process tree (HEY-584), which no migration drops. */
export type Peak = Readonly<{ memoryBytes: number; cores: number; at: number; jobs?: number; busiest?: Busiest; whole?: true }>;

/** The most cores a command used between two looks (HEY-581), the cores `of` which its scope could use then, and whether its quota stopped it (`held`). */
export type Busiest = Readonly<{ cores: number; of: number; held?: true }>;

/** Each key's peaks, oldest first. A key is `run:<role>:<kind>`, `cmd:<name>` or `command:<what it is>`. */
export type Peaks = Readonly<Record<string, readonly Peak[]>>;

/** What to expect a key to take, and from how many peaks. */
export type Expected = Readonly<{ memoryBytes: number; cores: number; samples: number }>;

/** How a live scope is named for learning: a run's unit by the keys of its kind, a command's scope by its command's. None for one the board cannot name. */
export type PeakKeys = Readonly<{ run: (unit: string) => readonly string[]; command: (scope: string) => readonly string[]; jobs?: (scope: string) => number | null; leases?: () => readonly LearntLease[] }>;

/** A lease as it is learnt: by its scope's name, or by its id when it has none, under `keys`, with the jobs its memory was sized for. */
export type LearntLease = Readonly<{ id: string; scope?: string; keys: readonly string[]; jobs: number }>;

/** Who is told the keys and peak of each run and command that is gone. */
export type PeakRecord = (keys: readonly string[], peak: Peak) => void;

/** What is known of a run or a command while its scopes live: its keys, the most memory, the most parts of it seen at one look, and each scope's CPU time at the first and latest look. */
export type Tracked = Readonly<{ keys: readonly string[]; counted?: Counted; busiest?: Busiest; jobs?: number; parts: number; unread?: true; isElsewhere?: true; memoryBytes: number; from: number; to: number; cpu: ReadonlyMap<string, Readonly<{ first: number; last: number }>> }>;

/** The look a command's next stretch of use is counted from: when it was, and the CPU time its scope had used. */
export type Counted = Readonly<{ at: number; usec: number }>;

/** What a tracked command keeps of its stretches of use. */
export type Stretches = Pick<Tracked, "counted" | "busiest">;

/** The scopes of one look that one tracked run or command is made of, the memory they make now, and how many of them are parts of a command's own scope. */
export type Seen = Readonly<{ scopes: readonly ScopeSample[]; memoryBytes: number; parts: number; tree?: readonly CgroupCpu[]; unread?: true; isElsewhere?: true }>;

/** One look, for one kind of thing tracked: when it was, how one is named, and who is told of one that is gone. */
export type Look = Readonly<{ at: number; keys: (name: string) => readonly string[]; jobs?: (name: string) => number | null; record: PeakRecord; hostCores?: number }>;

/** The peak keys a run's unit is learnt under. */
export type KeysOfUnit = (unit: string) => string[];

/** A peak whose command's lease held jobs, so its memory is shared out for each (HEY-246). */
export type WithJobs = { jobs: number };

/** The figure one peak has, such as its memory or its cores. */
export type PeakFigure = (peak: Peak) => number;

/** A look at a host's sample that learns from it. */
export type SampleLook = (sample: HostSample) => void;

/** The name a look is known by. */
export type LookName = { name: string };
