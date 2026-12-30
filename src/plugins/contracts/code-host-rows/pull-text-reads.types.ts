/** Types of pull-text-reads. */

import type { PullViewFields } from "./answer-shapes.types.ts";
import type { OpenPullHeads, OpenPullRead, RowsRun } from "./record-shapes.types.ts";

/** What a pull request, a branch or a file says, and the arguments that ask for it. */
export interface RowsPullTextReads {
  /**
   * One GET of a REST `path`, with its headers and the status line, as the gate's conditional reads send it.
   * @param path the REST path to read
   * @param etag the entity tag to be conditional on, or `null` for none
   */
  conditionalGetArgs(path: string, etag: string | null): string[];
  /**
   * One pull request's detail, asking the fields `fields` names.
   * @param number the pull request's number
   * @param fields the JSON fields to ask for
   */
  pullViewArgs(number: number, fields: string): string[];

  pullTextOf(repository: string, number: number | string, run: RowsRun): string;
  branchRefTextOf(repository: string, branch: string, run: RowsRun): string;
  addedFilesTextOf(repository: string, number: number | string, run: RowsRun): string;
  /**
   * The raw text of one file as a commit holds it.
   * @param repository the repository, as `owner/name`
   * @param file the file to read
   * @param file.path the file's path in the repository
   * @param file.ref the commit to read the file at
   * @param run the runner the read is made with
   */
  fileAtTextOf(repository: string, file: { path: string; ref: string }, run: RowsRun): string;
  defaultBranchFileTextOf(repository: string, path: string, run: RowsRun): string;

  readOpenPullHeads(repository: string, run: RowsRun, limit: number): OpenPullHeads;

  /**
   * The open pull requests of `repo` with their bodies, or `null` for "could not ask" (`plugins/github/pulls/open-pulls.ts`'s `openPullsOf`).
   * @param repository the repository, as `owner/name`
   * @param run the runner the read is made with
   */
  openPullBodiesOf(repository: string, run: RowsRun): OpenPullRead[] | null;

  pullRequestFieldsOf(request: { repo: string; number: number | string; fields: string; run: RowsRun }): PullViewFields | null;
}
