import type { History } from "./ui-asset-releases.test.support.ts";

/** The acts a history is made with, in either world. */
export type TagActs = Readonly<{
  /** Commit what is in the folder, and answer the commit. */
  commit: (message: string) => string;
  /** Leave `main` as it is and stand at `at`, so the next commit is on no branch that is kept. */
  leaveMain: (at: string) => void;
  backToMain: () => void;
  /** A lightweight tag on `at`, or on the commit checked out. */
  tag: (name: string, at?: string) => void;
  annotatedTag: (name: string) => void;
}>;

/** A merge with tags that are not releases cut on it, and another merge that carries a release. */
export type NoReleaseFixture = { merge: string; other: string };

/** The release to cut on a merge: the history it is made in, the merge, the tag, and whether the tag is annotated. */
export type ReleaseCut = { repo: History; merge: string; tag: string; annotated?: boolean };
