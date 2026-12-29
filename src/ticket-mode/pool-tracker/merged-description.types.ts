import type { MergedDescription, MergedFindings } from "../../plugins/contracts/code-host/pull-reads.types.ts";

/** A read that is asked once and answers with a value; a refusal is thrown again to each caller. */
export type Ask<T> = () => Promise<T>;

/** Reads a merged pull request's description by its web address, or null for "could not ask". */
export type DescriptionRead = (url: string) => Promise<MergedDescription | null>;

/** Reads a merged pull request, at most once in a pass: the answer is kept, a `null` among them, and so is a refusal, which is thrown again to whoever asks next in the pass. */
export type PassReader<T> = (url: string) => Promise<T | null>;

/** A pass's readers of merged pull requests, each null when the code host has none: the findings a planner is given, and the description that says what was declared, which needs no diff. */
export type PassReaders = Readonly<{ findings: PassReader<MergedFindings> | null; description: PassReader<MergedDescription> | null }>;
