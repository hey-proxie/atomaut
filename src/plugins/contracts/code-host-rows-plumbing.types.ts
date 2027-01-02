/** Types of code-host-rows-plumbing. */

import type { RowsRun } from "./code-host-rows/record-shapes.types.ts";
import type { AnsweringRun, RunnerRequest } from "./code-host-rows-facts.types.ts";

/** A completed workflow run as the tool-version agreement reads it: the run's id, the commit it ran, when it was created (ISO, as GitHub words it) and the event that started it (`merge_group`, `push`). */
export type CiRunRead = { id: number; sha: string; createdAt: string; event: string };

/** A pull request as the review eval reads it: its title and body, and the commits the change is between. */
export type EvalPullRead = { title: string; body: string; baseRefOid: string; headRefOid: string };

/** A row as the review eval reads it: its title and body. */
export type EvalRowRead = { title: string; body: string };

/** One comment or review of a past pull request; `path` is the file an inline comment is on. */
export type PastComment = { author: string; at: string; path: string | null; body: string };

/** A pull request as the ticket eval captures it: `startSha` is the commit its diff stands on, the merge base of its base commit and its head, null when the code host names none. */
export type PastPull = { createdAt: string; mergedAt: string | null; startSha: string | null; diff: string; comments: PastComment[] };

/** A commit whose message names what was searched for. */
export type NamingCommit = { sha: string; at: string; message: string };

/**
 * The code host's rows operations a caller asks for. A read that is refused THROWS (or answers `null` where its name says so): none returns an empty list for "could not ask".
 */
export interface RowsPlumbing {
  /**
   * When `tag` of `repo` was published as a release (epoch ms), or `null` when the release carries no date GitHub could parse. THROWS when the read is refused or is not JSON.
   * @param request the release asked about
   * @param request.repo the repo the release is of
   * @param request.tag the release's tag
   * @param request.run the runner to read with, when the caller has its own
   */
  releasePublishedAtOf(request: { repo: string; tag: string; run?: RowsRun }): number | null;
  /**
   * The newest COMPLETED run of the `ci.yml` workflow that gates `main` in `repo`: the newest of the merge queue's `merge_group` runs, else the newest on `main` (a repository with no queue). `null` when neither question returns a run.
   * THROWS when either read is refused or is not JSON (the second question is not asked when the first throws).
   * @param request the repo asked about
   * @param request.repo the repo the workflow runs are of
   * @param request.run the runner to read with, when the caller has its own
   */
  gatingCiRunOf(request: { repo: string; run?: RowsRun }): CiRunRead | null;
  /**
   * The whole log of workflow run `id` of `repo`, or `""` when GitHub says it has none (expired, or never kept): that is an answer about the run. THROWS on any other refusal.
   * @param request the workflow run asked about
   * @param request.repo the repo the run is of
   * @param request.id the run's id
   * @param request.run the runner to read with, when the caller has its own
   */
  ciRunLogOf(request: { repo: string; id: number; run?: RowsRun }): string;
  /**
   * The names of the labels on row `number` of `repo`, over REST (the REST pool and not GraphQL's). THROWS when the read is refused or is not JSON.
   * @param request the row asked about
   * @param request.repo the repo the row is in
   * @param request.number the row's number
   * @param request.run the runner to read with, when the caller has its own
   */
  restLabelNamesOf(request: { repo: string; number: number; run?: RowsRun }): string[];
  /** The GraphQL pool's probe as arguments: the cheapest call that names the pool, its budget and its reset in the headers of the answer (`-i`). The caller sends it through a runner of its own (the ledger's, as a queue's account). */
  graphqlPoolProbeArgs(): readonly string[];
  /**
   * A runner of the code host's program that NEVER THROWS: it answers how the program ended (its status, what it printed, the spawn error where there was one), and writes `options.input` to its standard input. The ledger's retry
   * runs a queued call with it (the call's directory, its account's environment, a bound, the stdin the call was queued with). A fake has no program, and its runner throws.
   * @param request the call's directory, its account's environment, a bound and the stdin it was queued with, when it has them
   */
  answeringRunnerWith(request?: RunnerRequest): AnsweringRun;
  /**
   * Pull request `number` of `repo`: its title, body and the two commits its change is between. THROWS when the read is refused or is not JSON.
   * @param request the pull request asked about
   * @param request.repo the repo the pull request is in
   * @param request.number the pull request's number
   * @param request.run the runner to read with, when the caller has its own
   */
  pullForReviewEvalOf(request: { repo: string; number: number; run?: RowsRun }): EvalPullRead;
  /**
   * Row `number` of `repo`: its title and body. THROWS when the read is refused or is not JSON.
   * @param request the row asked about
   * @param request.repo the repo the row is in
   * @param request.number the row's number
   * @param request.run the runner to read with, when the caller has its own
   */
  rowForReviewEvalOf(request: { repo: string; number: number; run?: RowsRun }): EvalRowRead;
  /**
   * Pull request `number` of `repo` as a past piece of work: when it was opened and merged, the commit it started from, its diff and every comment and review that says something. THROWS when a read is refused.
   * @param request the pull request asked about
   * @param request.repo the repo the pull request is in
   * @param request.number the pull request's number
   * @param request.run the runner to read with, when the caller has its own
   */
  pastPullOf(request: { repo: string; number: number; run?: RowsRun }): PastPull;
  /**
   * The commits of `repo`'s default branch whose message holds `text`, the first hundred the code host's search gives. THROWS when the read is refused or is not JSON.
   * @param request what is searched
   * @param request.repo the repo searched
   * @param request.text the words a message holds
   * @param request.run the runner to read with, when the caller has its own
   */
  commitsNamingOf(request: { repo: string; text: string; run?: RowsRun }): NamingCommit[];
}
