/** Types of release-reads. */

import type { ComparisonPage, ReleaseJob, ReleaseRecord, ReleaseRun } from "../answer-shapes.types.ts";
import type { RowsRun } from "../record-shapes.types.ts";

/** What the release readings read: merges, the release workflow's runs and jobs, commits, releases and comparisons. */
export interface RowsReleaseHistoryReads {
  /**
   * The latest `merged_at` among the newest-updated `window` closed pull requests of `repo`, printed raw (`null` for none).
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.window how many closed pull requests to read at most
   * @param request.run the runner the read is made with
   */
  lastMergeTextOf(request: { repo: string; window: number; run: RowsRun }): string;
  /**
   * The newest `window` runs of the release workflow on `main`: `{ id, event, status, conclusion, sha, createdAt, updatedAt, url }` of each.
   * @param request the runs to read
   * @param request.repo the repository, as `owner/name`
   * @param request.window how many runs to read at most
   * @param request.run the runner the read is made with
   */
  releaseRunsOf(request: { repo: string; window: number; run: RowsRun }): ReleaseRun[];
  /**
   * The jobs of a run of the release workflow: `named` is `{ name, conclusion }` of each, `failed` the failed jobs with the names of their failed steps.
   * @param request the run to read
   * @param request.repo the repository, as `owner/name`
   * @param request.runId the run's id
   * @param request.window how many runs were read, for the bound on the reading
   * @param request.shape which of the two shapes to return
   * @param request.run the runner the read is made with
   */
  releaseJobsOf(request: { repo: string; runId: number; window: number; shape: "named" | "failed"; run: RowsRun }): ReleaseJob[];
  /**
   * The names of the files in `.changeset/` on `main`, read from its git tree. THROWS when the read is refused or the answer says it was cut short (A11-540).
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with
   */
  changesetNamesOf(request: { repo: string; run: RowsRun }): string[];

  /**
   * The commit a tag or sha names, as `<sha> <parent shas, comma-joined>`.
   * @param request the ref to read
   * @param request.repo the repository, as `owner/name`
   * @param request.ref the tag or sha to read
   * @param request.run the runner the read is made with
   */
  commitAndParentsTextOf(request: { repo: string; ref: string; run: RowsRun }): string;
  /**
   * Every release of `repo`, drafts included, out of the pages.
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with
   */
  releasesOf(request: { repo: string; run: RowsRun }): ReleaseRecord[];
  /**
   * The pages of the comparison `base...head`: the status once, and the commits of `head` that `base` lacks.
   * @param request the comparison to read
   * @param request.repo the repository, as `owner/name`
   * @param request.base the base ref of the comparison
   * @param request.head the head ref of the comparison
   * @param request.run the runner the read is made with
   */
  compareRangeOf(request: { repo: string; base: string; head: string; run: RowsRun }): ComparisonPage[];
  /**
   * The merge commit of pull request `number` of `repo`, and when it merged.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the read is made with
   */
  pullMergeOf(request: { repo: string; number: number; run: RowsRun }): { mergeCommit: { oid?: string } | null; mergedAt: string | null };
}
