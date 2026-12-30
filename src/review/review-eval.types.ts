import type { TextSink } from "./review-eval/flags.types.ts";

/** The seams `main` reports through, and where its scratch trees and skill come from. */
export type MainIo = { out?: TextSink; err?: TextSink; workDir?: string; skillSource?: string; };

/** The seams a run reports through, and where its scratch trees and skill come from. */
export type RunIo = { out: TextSink; workDir?: string; skillSource?: string; };

/** A job of a pool: what a single item becomes. */
export type PooledWork<T, R> = (item: T) => Promise<R>;

/** What the replay script loads of the reviewer plugin's entry: its words for a first review. */
export type ReviewerWordsModule = { reviewWords: (gateWords: string, brief: { doneWhen: string | null; decisions?: string }) => string; };
