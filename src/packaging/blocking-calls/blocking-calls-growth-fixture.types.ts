import type { BaseReads } from "../ratchets/shrinking-list-fixture.types.ts";

/** The baseline file as it is written: the files it lists, the commands it names with the reason for each, and each board module's synchronous calls. */
export type BlockingBaseline = { files: string[]; commands: Record<string, string>; fileCalls?: Record<string, number> };

/** What judging the baseline asks of git: the base, and the files renamed since it. */
export type GrowthReads = BaseReads & Readonly<{ renamed: (repository: string, ref: string) => ReadonlyMap<string, string> }>;

/** Where the judged files moved: the checkout they are in, and the renames since the base, when they are known. */
export type GrowthMoves = { repo: string; renamed?: ReadonlyMap<string, string> };

/** The options of judging a checkout's baseline: the environment the base is read under, and what answers for git. */
export type GrowthOptions = { environment?: NodeJS.ProcessEnv; reads?: GrowthReads };

/** The files a change added to the baseline, and how the judgement was made (against the base, or the first baseline only). */
export type GrowthJudgement = { grown: string[]; judged: string };

/** Each module's synchronous calls, by its path from the root. */
export type CallCounts = Readonly<Record<string, number>>;

/** The counts of the base, and those of the change. */
export type CountsChange = Readonly<{ earlier: CallCounts; current: CallCounts }>;
