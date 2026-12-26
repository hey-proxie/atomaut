/** What the reading asks of the checkout. A question git cannot answer THROWS. `pull-request-changed-files-memory.test.support.ts` answers the same from memory. */
export interface PullRequestGit {
  /** How many parents of `HEAD` the checkout holds. */
  parentCount(): number;
  /** Fetch one more level of history from `origin`. */
  deepen(): void;
  /** The paths `HEAD^1..HEAD` changes that git's `--diff-filter` letters `filter` name. */
  changed(filter: string): string[];
}
