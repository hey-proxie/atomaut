/**
 * What ancestry asks of one repository's clone: parsed facts, never git's text. A question git could not answer THROWS, so it is never read as "no" or as an empty answer.
 */
export type CloneGit = Readonly<{
  /** Whether the clone holds the commit. */
  holds: (commit: string) => boolean;
  /** Whether `older` is an ancestor of `newer`, or is it. */
  isAncestor: (older: string, newer: string) => boolean;
  /** The commits reachable from `head` and not from `base`, oldest first. */
  commitsBetween: (base: string, head: string) => string[];
  /** The parents of a commit the clone holds. */
  parentsOf: (commit: string) => string[];
  /** Every tag the clone holds and the commit it names, an annotated tag peeled to its commit. */
  tagCommits: () => Map<string, string>;
  /** One `git fetch --tags origin`. */
  fetchTags: () => void;
}>;
