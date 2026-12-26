import type { DeclaredClones, MergedPr, Readers, Release, Repository } from "../dora/index.types.ts";
import type { cloneReader } from "../dora/clone-ancestry.ts";
import type { dora, measureRepository, measureScope, readScope } from "./dora.ts";

/** The blocks of a repository's reading that a metric is read from. */
export type DoraBlock = "deploymentFrequency" | "leadTime" | "promotionLeadTime" | "qualified" | "changeFailure" | "restore";

/** One metric of the report: its id, which way is better, the block it comes from, its target, and how it is read and printed. */
export type DoraMetric = {
  id: string; title: string; label: string; better: "lower" | "higher"; block: DoraBlock;
  targetMinutes: number | null; of: (block: any) => number | null; text: (block: any) => string;
};

/** The report the four metrics are assembled into, for every declared repository. */
export type DoraReport = ReturnType<typeof dora>;

/** One repository's reading as the report holds it. */
export type RepositoryReading = DoraReport["repositories"][number];

/** A metric's state for one repository: a number, or why there is none (`undefined` is empty, `unknown` is unreadable). */
export type MetricState = { state: "value"; value: number | null; } | { state: "undefined" | "unknown"; reason: string; };

/** One metric of one repository as it is declared today, and whether it is undefined today. */
export type DoraDeclaration = { id: string; label: string; better: "lower" | "higher"; undefinedToday: boolean; };

/** The inputs of `readDora`: the declared repositories, the time, and the readers (GitHub's by default). */
export type ReadDoraInput = { repositories: Repository[]; now: number; readers?: Readers; };

/** The inputs of `dora`: the declared repositories, the readers and the time. */
export type DoraInput = { repositories: Repository[]; readers: Readers; now: number; };

/** One repository's reading as `measureRepository` returns it. */
export type MeasuredReading = ReturnType<typeof measureRepository>;

/** The inputs of `doraReport`: the readings already taken and the time the report is dated. */
export type DoraReportInput = { readings: MeasuredReading[]; now: number; };

/** The options of `measureRepository`: the time the window ends, and where each repository is cloned. */
export type MeasureOptions = { now: number; clones?: DeclaredClones; };

/** The clone reader of one repository. */
export type CloneReaderOf = ReturnType<typeof cloneReader>;

/** A release with its publish time read as a number of milliseconds. */
export type StampedRelease = Release & { at: number; };

/** The two reads every metric stands on: the releases in publish order, and the merged pull requests (`null` when they were refused). */
export type ReleaseSources = { releases: StampedRelease[]; merged: MergedPr[] | null; };

/** The reason a repository's two reads could not both be taken. */
export type SourcesRefusal = { refusal: string; };

/** The inputs of `readScope`: the repository, its readers, the window's start, its clone reader and the sources already read. */
export type ReadScopeInput = { repository: Repository; readers: Readers; windowStart: number; clone: CloneReaderOf; sources: ReleaseSources; };

/** What a repository's scope comes to: its releases, merged changes, regressions and ancestry. */
export type ScopeRead = ReturnType<typeof readScope>;

/** What the measures of a repository come to. */
export type MeasuresOf = ReturnType<typeof measureScope>;

/** The inputs of `measureScope`: the repository, its readers, the time, the window's start and its scope. */
export type MeasureScopeInput = { repository: Repository; readers: Readers; now: number; windowStart: number; scope: ScopeRead; };

/** The inputs of `readingOf`: the repository, its scope and measures, the window's start and the time. */
export type ReadingOfInput = { repository: Repository; scope: ScopeRead; measures: MeasuresOf; windowStart: number; now: number; };

/** The three readings of a repository whose refusals the report names, each `null` when that reading was taken. */
export type RepositoryReadings = { lead: string | null; channel: string | null; fixing: string | null; };

/** The inputs of `readSources`: the repository, its readers, the window's start and its clone reader. */
export type ReadSourcesInput = { repository: Repository; readers: Readers; windowStart: number; clone: CloneReaderOf; };

/** The outcome of `readSources`: the refusal, or the sources read. */
export type SourcesOutcome = SourcesRefusal | ReleaseSources;

/** The inputs of `channelBlocksOf`: the repository, its readers, the window's start, its versions and the time. */
export type ChannelBlocksInput = { repository: Repository; readers: Readers; windowStart: number; versions: StampedRelease[]; now: number; };

/** The inputs of `readPromotions`: the repository, its readers, the window's start and its versions. */
export type ReadPromotionsInput = { repository: Repository; readers: Readers; windowStart: number; versions: Release[]; };

/** The inputs of `readDistributionTags`: the repository, its readers and its versions. */
export type ReadDistributionTagsInput = { repository: Repository; readers: Readers; versions: Release[]; };

/** The inputs of `readReleases`: the repository, its readers, the window's start and its clone reader. */
export type ReadReleasesInput = { repository: Repository; readers: Readers; windowStart: number; clone: CloneReaderOf; };

/** The limits one repository's read is bounded by, in milliseconds. */
export type ReadLimits = { timeoutMs?: number; repositoryMs?: number; };

/** The inputs of `readRepository`: the repository, its readers, the time, the limits and where it is cloned. */
export type ReadRepositoryInput = { repository: Repository; readers?: Readers; now: number; limits?: ReadLimits; clones?: DeclaredClones; };

/** The inputs of `measureOrUnknown`: the repository, its readers, the time and where it is cloned. */
export type MeasureOrUnknownInput = { repository: Repository; readers: Readers; now: number; clones: DeclaredClones; };

/** The `ancestry` field of a reading, which an older report may not have. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- a report saved before the field existed has no `ancestry` key on disk, while dora.ts writes null (source() at dora.ts:268, and the unknown reading at dora.ts:291)
export type AncestryField = { ancestry?: string | null };

