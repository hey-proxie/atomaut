import type { CloneTags } from "./clone-ancestry.ts";
import type { CloneGit } from "./clone-git.types.ts";
import type { DeclaredClones, Repository } from "./index.types.ts";

/** How each range of one repository was answered: by the clone, by GitHub, and why the clone did not answer. */
export type CloneTally = { noteWhy: (reason: string) => void; countClone: () => void; fellBackTo: <T>(read: () => T) => T; describe: () => string; };

/** What a clone reader is made from: the repository and the clones declared for it. */
export type CloneReaderOptions = { repository: Repository; clones: DeclaredClones; };

/** A repository's name, with the declaration of its clones. */
export type NamedClones = { name: string; clones: DeclaredClones; };

/** Two commits, the older first. */
export type CommitPair = { base: string; head: string };

/** One range to read from a repository's clone, with the tally and tags it is counted in. */
export type CloneRangeRequest = { git: CloneGit | null; name: string; tally: CloneTally; tags: CloneTags; base: string; head: string; };

/** The commits that must be held by the clone, and the tags it is asked through. */
export type MissingCommitQuery = { git: CloneGit; tags: CloneTags; commits: string[]; };

/** A commit whose only parent is asked for, in the clone it is held by. */
export type ParentInCloneQuery = { git: CloneGit | null; commit: string; };

/** How many ranges the clone answered and GitHub answered, and why the clone did not answer them all. */
export type CloneSourceCount = { clone: number; github: number; why: string | null; };

/** A host declaration file, as far as its clones are read. */
export type CloneDeclaration = { clones?: unknown };
