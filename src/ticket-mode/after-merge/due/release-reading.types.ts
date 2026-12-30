import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import type { ReleasesHolding } from "../../../plugins/contracts/code-host-releases.types.ts";
import type { Offering } from "../../../plugins/has-features.types.ts";
import type { RepeatedReads } from "../../repeated-reads/repeated-reads.ts";
import type { Merge } from "./installed.types.ts";

/** The last time a repository's releases were asked for: when, with which commits, and what it answered (null: it could not be asked). */
export type AskedReleases = Readonly<{ at: number; commits: readonly string[]; answer: ReleasesHolding | null }>;

/** The last time a pull request's merge commit was asked for: when, and the commit, null when it was not said. */
export type AskedCommit = Readonly<{ at: number; commit: string | null }>;

/** What one board has read of releases: each repository's last ask, the commits read as held (`<repository> <commit>`), and the merge commits asked for by pull request address; `turn.last` is the read under way, which the next one waits for. */
export type ReleaseMemory = Readonly<{ asked: Map<string, AskedReleases>; held: Set<string>; commits: Map<string, AskedCommit>; turn: { last: Promise<unknown> } }>;

/** What a read needs: the code host, the memory of the reads, the clock, the rule for a read a sweep asks again, and the tool's own repository (null when it is unknown). */
export type ReleaseReads = Readonly<{
  codeHost: Pick<CodeHost, "readReleasesHolding" | "readPullMerge">;
  memory: ReleaseMemory;
  now: () => number;
  reads: Pick<RepeatedReads, "missed" | "answered">;
  own: string | null;
}>;

/** {@link ReleaseReads} whose code host can say which commits a release holds. */
export type ReleasesOffered = ReleaseReads & Readonly<{ codeHost: Offering<ReleaseReads["codeHost"], "readReleasesHolding"> }>;

/** Whether a release holds a merge: true or false when the reading says, undefined when it says nothing and the hour decides. */
export type Released = (merge: Merge) => boolean | undefined;

/** One read a sweep asks again: the key and words the rule of repeated reads counts it under, and the call. */
export type AskedAgain<T> = Readonly<{ key: string; words: string; read: () => Promise<T | null> }>;

/** The merges a sweep reads for: those checks wait to see installed (`merges`), and those a check waits to see released (`awaited`). */
export type DueMerges = Readonly<{ merges: readonly Merge[]; awaited: readonly Merge[] }>;
