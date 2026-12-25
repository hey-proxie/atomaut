/**
 * The code host reads of the hold command: the pull request a hold is about, how messages name it, the program that answers each
 * question, and the reads of a held pull request, its labels, its target row and its auto-merge state.
 */
import { assertNoLeakInArgv } from "../lib/leak-patterns.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import type { HoldTargetRead } from "../plugins/contracts/code-host-rows-pullwork.ts";
import { rows } from "../plugins/rows.ts";
import type { RefFact } from "../holds/wait-condition.ts";
import type { PullRequestRef } from "../pulls/pr-hold-state.types.ts";
import { REPO } from "../project/project-identity.ts";

/**
 * The pull request a hold is about, with its repository (`owner/repo`) and the project's key for it: `""` is the first repository (#3479).
 */
export type HeldPr = { number: number, repo: string, key: string };

/** @param pr @returns {string} how a message names it: `#7`, or `agent-org#7` */
export const mention = (pr: HeldPr): string => (pr.key === "" ? `#${pr.number}` : `${pr.key}#${pr.number}`);

/**
 * The calls of the first repository that never carried `--repo` (the merge and the auto-merge read) stay as they were; a keyed one
 * is aimed, because without it `gh` answers for whatever repository the working directory is (#3479).
 * @param pr @returns {{ repo?: string }}
 */
export const aimedIfKeyed = (pr: HeldPr): { repo?: string } => (pr.key === "" ? {} : { repo: pr.repo });

/** @param pr @returns {string} the same aim as text for a command an operator is told to type, with its trailing space */
export const aimedFlags = (pr: HeldPr): string => (pr.key === "" ? "" : `--repo ${pr.repo} `);

/** What `execFileSync` let a program print before it cut it off (1 MiB), which every `gh` call here has been held to. */
const EXEC_FILE_BUFFER = 1024 * 1024;

/**
 * The code host's program, run as this command always ran `gh`: what it says on stderr kept to the failure (the label that was not found is read off it), and the leak guard in the RUNNER, so a body is checked
 * wherever it is sent (#1053: every script that sends a body to GitHub is declared in `TRACKER_WRITERS` and guarded). A11-160: the process is the code host's, and what is asked of it is a named operation of its rows.
 * @returns
 */
export const hostRun = (): RowsRun => rows().runnerWith({ echo: false, maxBuffer: EXEC_FILE_BUFFER, guard: (args) => assertNoLeakInArgv(rows().command, [...args]) });

/**
 * This PR's labels, or `null` when the answer could not be had.
 *
 * NEVER `[]` ON FAILURE. An empty list reads as "nobody holds this PR", which is the answer that lets
 * you proceed — so a failed lookup returning it would hand out a hold on the strength of a network
 * error. The same rule `merge-guard.ts` applies to every one of its own lookups.
 *
 * @param number the pull request's number
 * @param repo `owner/repo`; the first repository's when absent
 */
export function prLabels(number: number, repo: string = REPO): string[] | null {
  try {
    return rows().heldPullLabelsOf({ repo, number, run: hostRun() });
  } catch {
    return null;
  }
}

/**
 * A pull request's named fields, or `null` when they could not be had. Absence is not proof, so the caller notes it and reads no further edge from it.
 * @param repo `owner/repo` the pull request is in
 * @param number the pull request's number
 * @param fields the comma-separated fields to read, such as `body,comments`
 */
export function readPullRequest(repo: string, number: number, fields: string): Record<string, any> | null {
  return rows().pullRequestFieldsOf({ repo, number, fields, run: hostRun() });
}

/**
 * THE TARGET ROW'S STATE, LABELS, CLOSING PULL REQUESTS AND RAW ROW (its body and comments, for the waits it declares), in one `gh issue view`, or `null` when it could
 * not be had. `closedByPullRequestsReferences` lists a pull request that is open or MERGED (measured on #4641, closed by merged agent-org#556), and a merged one has closed
 * the row, so on an OPEN row every reference is an open pull request. A pull request number fails `gh issue view` and reads `null`, which is not a refusal.
 * @param target @returns {{ fact: RefFact, openPullRequests: PullRequestRef[], row: any } | null}
 * @param target.repo the string
 * @param target.number the number
 */
export function readTargetFacts(target: { repo: string; number: number; }): { fact: RefFact; openPullRequests: PullRequestRef[]; row: any; } | null {
  try {
    return factsOfTargetRow(rows().holdTargetRowOf({ repo: target.repo, number: target.number, run: hostRun() }));
  } catch {
    return null;
  }
}

function factsOfTargetRow(read: HoldTargetRead | null): { fact: RefFact; openPullRequests: PullRequestRef[]; row: any; } | null {
  if (read === null) return null;
  return { fact: { state: read.state as RefFact["state"], labels: read.labels, resolvedAt: null, changedAt: null }, openPullRequests: read.openPullRequests, row: read.row };
}

/**
 * This PR's `autoMergeRequest`, or `null` when the answer could not be had -- and the two are NOT the
 * same thing, which is why the callers below check what they got rather than its truthiness.
 *
 * The read returns `state` alongside `autoMergeRequest`, because a null `autoMergeRequest` means either disarmed or merged, and only `state` tells them apart.
 * The operation answers `null` for a refused read itself; the catch covers the refusals of `rows()` and `hostRun()`, which come before the call.
 * @param pr the held pull request
 */
export function readAutoMerge(pr: HeldPr): { autoMergeRequest?: unknown; } | null {
  try {
    return rows().autoMergeOfHeldPull({ repo: pr.repo, number: pr.number, run: hostRun() });
  } catch {
    return null;
  }
}
