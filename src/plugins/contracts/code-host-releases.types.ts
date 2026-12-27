/**
 * What a repository's published releases hold of some commits (code host contract 5.11, HEY-469). A published release is one that is neither a draft nor a prerelease.
 * `publishes`: the repository has at least one. `held`: the commits asked about that one of them holds. `unread`: the commits the host could not compare, so one bad commit does not spoil the answer for the others.
 */
export type ReleasesHolding = Readonly<{ publishes: boolean; held: readonly string[]; unread: readonly string[] }>;

/** The read of releases a code host may answer (contract 5.11). */
export interface CodeHostReleases {
  /**
   * Contract 5.11 (HEY-469). Which of `commits` a published release of `repository` (`owner/name`) holds, as a {@link ReleasesHolding}, or null for "could not ask": a repository the host cannot read, a refused read and an answer it cannot read are all null,
   * never "it has no releases". It READS ONLY. A host without it is asked nothing, and the board then counts a merge into another repository as released after an hour.
   */
  readReleasesHolding?(repository: string, commits: readonly string[]): Promise<ReleasesHolding | null>;
}
