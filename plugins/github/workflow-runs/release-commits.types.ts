import type { ReleasesHolding } from "../../../src/plugins/contracts/code-host-releases.types.ts";
import type { AsyncGh } from "../index.types.ts";

/** The runners of the release read: `listing` reads the releases, conditional on what it read before, and `compare` compares a commit with a release. */
export type ReleaseRunners = Readonly<{ listing: AsyncGh; compare: AsyncGh }>;

/** What one reader keeps: whether the release `tag` holds a commit, by repository, commit and tag. */
export type ComparedReleases = Map<string, boolean>;

/** The read the reader answers. */
export type CommitsReader = (repository: string, commits: readonly string[]) => Promise<ReleasesHolding | null>;

/** The commits to look for in the releases `tags`, newest first. */
export type CommitsSought = Readonly<{ repository: string; commits: readonly string[]; tags: readonly string[] }>;

/** One commit to look for in the releases `tags`, newest first. */
export type CommitSought = Readonly<{ repository: string; commit: string; tags: readonly string[] }>;

/** What the releases say of one commit: one holds it, none does, or a compare that could have said was refused. */
export type CommitInReleases = "held" | "not-held" | "unread";

/** A commit and the release `tag` of `repository` it is compared with. */
export type Compared = Readonly<{ repository: string; commit: string; tag: string }>;

/** The fields of a release of GitHub's answer the read takes. */
export type Release = { tag_name: string; draft: boolean; prerelease: boolean; published_at: string | null };
