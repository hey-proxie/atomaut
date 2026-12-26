import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { MergeFlow } from "../../plugins/contracts/code-host.types.ts";
import type { PullHead } from "./view-types-and-filters.ts";

/** What the watch can ask of the code host about a repository's merge flow: the answer, or null/undefined when it could not say. Asked only for a pull request that needs it. */
export type FlowOf = (repository: string) => Promise<MergeFlow | null | undefined>;

/** One watch's timing for the stamps: the heads the last watch recorded, by address (if any), and the time of this watch in milliseconds. */
export type MarkWatch = { before: Readonly<Record<string, PullHead>> | undefined; now: number };

/** What one pull request's marks are read from: its address, head and host read, the head the last watch recorded, the time of this watch and the flow lookup. */
export type HeadMark = Readonly<{ url: string; head: PullHead; read: PullFeedback; earlier: PullHead | undefined; now: number; flowOf: FlowOf }>;

/** The watch of the marks, with the flow lookup the merge-flow marks need. */
export type MarkWatchFlow = MarkWatch & Readonly<{ flowOf: FlowOf }>;
