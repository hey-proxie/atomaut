import type { Stats } from "node:fs";
import type * as promises from "node:fs/promises";
import type { ClosedPull, MergedPull } from "../ticket-source/outcome.types.ts";

/** The pull requests of a run that have ended, as the outcome file lists them. */
export type SettledPulls = Readonly<{ merged: readonly MergedPull[]; closed: readonly ClosedPull[] }>;

/** What is known of when each closed pull request closed, by address: a time (ISO), or null when the host did not say. A pull request not in the record has not been asked. */
export type ClosedTimes = ReadonlyMap<string, string | null>;

/** One pull request of a run that ended: merged, or closed unmerged. */
export type EndedPull = Readonly<{ merged: MergedPull } | { closed: ClosedPull }>;

/** The file calls the write of an outcome file makes: `node:fs/promises`, but for a test. */
export type OutcomeFiles = Pick<typeof promises, "readFile" | "rename" | "rm" | "stat" | "utimes" | "writeFile">;

/** What a write of an outcome file works with: the file calls, and whether its lists are still the ones to write. */
export type SettledWrite = Readonly<{ files: OutcomeFiles; isStillWanted: () => boolean }>;

/** What became of a write: `written`; `left`, the file needed or took none; or `superseded`, to be decided again. */
export type SettledWriteResult = "written" | "left" | "superseded";

/** A write of an outcome file that has read it, with what the file was then. */
export type ReadOutcomeWrite = SettledWrite & Readonly<{ read: Stats }>;

/** Any one of the file calls, as a test that wraps them calls it. */
export type FileCall = (...all: unknown[]) => Promise<unknown>;

/** What a test runs ahead of a file call. */
export type BeforeCall = () => unknown;
