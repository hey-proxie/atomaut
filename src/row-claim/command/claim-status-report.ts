/**
 * Prints a row's status and its back-to-back (B4) report: the claim, the file overlaps and the holders a claim would meet, as the operator reads them.
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { claimedObjects, claimStatus, fetchClaimComments } from "../claim-record-reading.ts";
import { recordCheckSafely, recordClaimRefusal } from "../claim-refusal-and-check-logs.ts";
import type { CheckReachability } from "../claim-refusal-and-check-logs.types.ts";
import { claimGh } from "../claim-runners-and-vocabulary.ts";
import type { Tracker } from "../claim-runners-and-vocabulary.types.ts";
import { fetchLabels } from "../claim-writes/claim-release-and-decline/row-read.ts";
import { lookupIssueBody } from "../eligibility/template-fields-rule.ts";
import type { SpawnFailure, StatusFacts, StatusRecord, TrackerStatusInputs, UnclaimedRow } from "./claim-status-report.types.ts";
import { reportB4 } from "./claim-status-report/b4-report.ts";
import { filedByText, printClaimedRow } from "./claim-status-report/claimed-row-line.ts";
import { trackerFor } from "./claim-status-report/tracker-lookup.ts";

/**
 * The row is read in the tracker `trackerKey` names, the first one by default. It is its own function for a second tracker, because the unclaimed branch of `renderStatus` is pinned to read the first tracker's B4 literally.
 * The recorded branch and worktree come from the claim comment, the same resolution `declineRow` uses, so the two cannot disagree about which directory a claim is holding open.
 * @param issueNumber the row
 * @param trackerKey the tracker key the command named
 */
export function runStatus(issueNumber: number, trackerKey: string = "") {
  const found = trackerFor(trackerKey);
  if (found.ok) {readAndRenderStatus(issueNumber, trackerKey, found.tracker);}
  else {reportUndetermined(found.reason);}
}

function reportUndetermined(reason: string) {
  process.stderr.write(`COULD NOT DETERMINE: ${reason}\n`);
  recordClaimRefusal(reason);
  process.exitCode = 2;
}

function readAndRenderStatus(issueNumber: number, trackerKey: string, tracker: Tracker) {
  try {
    renderReadStatus(issueNumber, trackerKey, tracker);
  } catch (error) {
    reportUndetermined((error as Error).message);
  }
}

function renderReadStatus(issueNumber: number, trackerKey: string, tracker: Tracker) {
  const { repo } = tracker;
  const { labels, title } = fetchLabels(issueNumber, { repo });
  const body = lookupIssueBody(issueNumber, { run: claimGh, repo });
  const recorded = claimedObjects({ labels, comments: fetchClaimComments(issueNumber, { repo }) });
  if (trackerKey !== "") {
    renderTrackerStatus(tracker, { issueNumber, title, status: claimStatus(labels), body, recorded });
    return;
  }
  renderStatus(issueNumber, { title, status: claimStatus(labels) }, { body, recorded });
}

/**
 * `renderStatus` for a row of a tracker that is not the first: the same three-state answer and the same B4, named `<key>#<n>` so two trackers' row 7 read as two rows. The reachability read is left out and said to be, since `row-reachability.ts` reads the first tracker's rows and would answer about the wrong one. The log entry carries the key, so it is never taken for the first tracker's `check`.
 * @param tracker the tracker the row is in
 * @param given the row's facts
 * @param given.issueNumber the row
 * @param given.title the row's title
 * @param given.status the row's claim status
 * @param given.body the row's raw body, `null` on a failed lookup
 * @param given.recorded the branch and worktree the claim recorded
 */
export function renderTrackerStatus(tracker: Tracker, { issueNumber, title, status, body, recorded }: TrackerStatusInputs) {
  const filedBy = filedByText(body);
  if (!status.claimed) {
    renderTrackerUnclaimed(tracker, { issueNumber, title, filedBy });
    return;
  }
  printClaimedRow({ subject: `${tracker.key}#${issueNumber}`, title, filedBy, status, recorded });
  recordCheckSafely({ issueNumber, tracker: tracker.key, claimed: true, started: status.started, sessions: status.sessions, reachability: null });
}

function renderTrackerUnclaimed(tracker: Tracker, { issueNumber, title, filedBy }: UnclaimedRow) {
  const name = `${tracker.key}#${issueNumber}`;
  process.stdout.write(`UNCLAIMED -- ${name} "${title}" -- Filed-by: ${filedBy}\n`);
  process.stdout.write(`REACHABILITY: not run for ${name} -- \`row-reachability.ts\` reads the first tracker's rows only, so its answer would be about another row (#2617).\n`);
  reportB4(issueNumber, { repo: tracker.repo });
  process.exitCode = 0;
  recordCheckSafely({ issueNumber, tracker: tracker.key, claimed: false, started: false, sessions: [], reachability: null });
}

/**
 * Renders the three-state read `claimStatus` makes possible, shared by `--row=` and `check`. A boolean
 * "claimed" cannot express the state #176 is about -- see the file header.
 *
 * UNCLAIMED IS NOT THE SAME AS STARTABLE (#177), and the labels cannot tell you which. Three rows on
 * 2026-09-07 were `ready`, not `fleet-gated`, correctly classified, and unstartable: one held by an
 * unmerged branch, one whose step 1 could not reproduce on `main`, and one whose SUBJECT existed on a
 * single open PR and nowhere else. A worker should learn that here rather than at step 1, which is where
 * the evening goes -- so an unclaimed row also gets `reportReachability`'s answer, REPORTED, NEVER
 * ENFORCED: the exit code below is untouched, because the inference is coarse (the blocking PR may land
 * in ten minutes, or the worker may mean to build on that branch) and a check that refuses a claim on it
 * would be bypassed and then not consulted at all.
 *
 * @param issueNumber the number
 * @param row the row's title and claim status
 * @param row.title the string
 * @param row.status the object with `claimed`, `started`, `sessions`, and 2 more
 * @param read
 *   `body` is the row's raw body, for #771's `Filed-by:` line -- `null` on a failed lookup, printed
 *   distinctly from a genuinely absent line (CANNOT_ASK is not "unrecorded"). `recorded` is #987's
 *   branch/worktree, resolved from the claim comment rather than from `status`'s labels; bundled with
 *   `body` rather than added as a fifth parameter, per this repo's own argument-object convention.
 * @param read.body `body` is the row's raw body, for #771's `Filed-by:` line -- `null` on a failed lookup, printed distinctly from a genuinely absent line (CANNOT_ASK is not "unrecorded").
 * @param read.recorded `recorded` is #987's branch/worktree, resolved from the claim comment rather than from `status`'s labels
 * B4, read-only, is printed after reachability, since reachability says whether the work can start at all and B4 whether the claim will be allowed.
 * Filed-by is printed for both branches, since who filed a row is a fact about the row, whether or not it is claimed.
 */
export function renderStatus(issueNumber: number, { title, status }: StatusFacts, { body, recorded }: StatusRecord) {
  const filedBy = filedByText(body);
  if (!status.claimed) {
    renderUnclaimed(issueNumber, title, filedBy);
    return;
  }
  printClaimedRow({ subject: `#${issueNumber}`, title, filedBy, status, recorded });
  recordCheckSafely({ issueNumber, claimed: true, started: status.started, sessions: status.sessions,
    reachability: null });
}

function renderUnclaimed(issueNumber: number, title: string, filedBy: string) {
  process.stdout.write(`UNCLAIMED -- #${issueNumber} "${title}" -- Filed-by: ${filedBy}\n`);
  process.exitCode = 0;
  const reachability = reportReachability(issueNumber);
  reportB4(issueNumber);
  recordCheckSafely({ issueNumber, claimed: false, started: false, sessions: [], reachability });
}

/**
 * Runs the reachability report as a separate process. It is not imported, since it walks every remote ref and shells `git` dozens of times, and a slow claim tool is one people stop running before claiming.
 * Its failure is not this command's failure: swallowing the reachability error keeps "could not tell whether it is startable" from reading as "could not tell whether it is claimed". The exit code is never touched here.
 * @param issueNumber the row
 * @returns the verdict's exit code (`null` when the spawn itself failed) and its output
 */
export function reportReachability(issueNumber: number): CheckReachability {
  try {
    return { code: 0, output: runReachability(issueNumber) };
  } catch (error) {
    return failedReachability(error);
  }
}

function runReachability(issueNumber: number): string {
  const out = execFileSync("node",
    [fileURLToPath(new URL("../../row-reachability.ts", import.meta.url)), String(issueNumber)],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  process.stdout.write(out);
  return out;
}

function failedReachability(error: unknown): CheckReachability {
  const spawned = (error as SpawnFailure);
  const output = `${spawned.stdout ?? ""}${spawned.stderr ?? ""}`;
  process.stdout.write(output);
  return { code: typeof spawned.status === "number" ? spawned.status : null, output };
}
