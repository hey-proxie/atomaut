// @ts-check
/**
 * The queue is the open pull requests, and nothing else merges.
 * It never runs `git merge` and never pushes: landing a PR is `gh pr merge`, which cannot merge a branch that has no PR and refuses one whose checks are not green.
 */

import { appendFileSync } from "node:fs";

import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import type { QueuePull } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { delegates } from "../plugins/rows.ts";
import { REPO } from "../project/project-identity.ts";
import type { LookupRead, MergeWantedInput, QueueAnswerInput, QueueIo, QueueRead, RunMergeQueueInput } from "./merge-queue.types.ts";
import { appendJsonl, orphanedBranchLogPath, orphanedCommitsFrom,orphanRecord } from "./merge-queue/orphaned-branch.ts";
import type { PullToMerge } from "./merge-queue/orphaned-branch.types.ts";
import { refusalFor } from "./merge-queue/refusal.ts";

/**
 * The exit codes. 2 is not 0, since "could not ask" and "asked and found nothing" are never one answer, and 3 is not 1, since that pull request did merge.
 *   0  the queue was read, or the named pull request merged
 *   1  the named pull request is not mergeable: the reason is printed
 *   2  the queue could not be read, or holds no pull request at all
 *   3  the named pull request merged, and a step after the merge failed: the merge stands
 */
export const EXIT = { DONE: 0, NOT_MERGEABLE: 1, CANNOT_TELL: 2, MERGED_THEN_STEP_FAILED: 3 };

/**
 * #1482: what `runMergeQueue` does its I/O through, so a test drives the entry point with every seam injected. What it asks of the code host (the open pull requests, the merge, the comparison with `main`
 * and the branch's deletion) is the code host's `rows` (A11-160, step 5), which a test substitutes; the plugin runs those with the git variables a hook sets taken off, so a `gh` started from a
 * worktree is not aimed at the wrong repository.
 */

const reads = delegates("openPullsForQueue", "mergeQueuedPull", "compareWithMain", "deleteBranchOf");

/**
 * Runs the queue only when this file is the entry point, so importing it runs nothing.
 * A test that imports the module to call `refusalFor` would otherwise run the queue, exit, and pass having checked nothing.
 * The check compares `pathToFileURL(...).href`, because string concatenation never matches a path containing a space.
 */
export function main() {
  refuseUnknownFlags(["--merge"], { entry: new URL("../commands/pulls/merge-queue-cli.ts", import.meta.url).href, command: "node packages/agent-org/src/commands/pulls/merge-queue-cli.ts" });
  process.exitCode = runMergeQueue({ argv: process.argv });
}

/**
 * #1482: THE ENTRY POINT WITH ITS SEAMS INJECTED. `main` is this plus the unknown-flag refusal and `process.exitCode`,
 * so a test drives the path `--merge` runs -- the order of the writes and the code the process exits with.
 * @param given the command line and the seams a test replaces
 * @param given.argv the command line as `process.argv` gives it
 * @param given.append the appender for the orphaned-branch log, `appendFileSync` by default
 * @param given.logPath the path of the orphaned-branch log
 * @param given.out where the listing and the merge output are written
 * @param given.err where refusals, warnings and errors are written
 * @returns one of `EXIT`
 */
export function runMergeQueue({ argv, append = appendFileSync, logPath = orphanedBranchLogPath,
  out = (text) => { process.stdout.write(text); }, err: error = (text) => { process.stderr.write(text); } }: RunMergeQueueInput): number {
  const wanted = wantedPrNumber(argv);
  const read = readOpenPulls(error);
  if (read === null) return EXIT.CANNOT_TELL;
  return queueAnswer({ prs: read.prs, wanted, io: { append, logPath, out, err: error } });
}

function readOpenPulls(error_: QueueIo["err"]): QueueRead | null {
  try {
    return { prs: reads.openPullsForQueue() };
  } catch (error) {
    error_(`could not ask GitHub for the queue: ${(error as Error).message}\n`);
    return null;
  }
}

function queueAnswer({ prs, wanted, io }: QueueAnswerInput): number {
  if (prs.length === 0) {
    io.err("INCONCLUSIVE: no open PRs. An empty queue and an unread one are different.\n");
    return EXIT.CANNOT_TELL;
  }
  if (!wanted) return listPulls(prs, io.out);
  return mergeWanted({ prs, wanted, io });
}

function listPulls(prs: QueuePull[], out: QueueIo["out"]): number {
  for (const pr of prs) {
    const why = refusalFor(pr);
    out(`${why ? "HELD " : "READY"}  #${pr.number}  ${pr.headRefName}\n` + (why ? `        ${why}\n` : ""));
  }
  return EXIT.DONE;
}

function mergeWanted({ prs, wanted, io }: MergeWantedInput): number {
  const pr = prs.find((p) => String(p.number) === wanted);
  if (!pr) {
    io.err(`#${wanted} is not an open PR. The queue is the open PRs; nothing else merges.\n`);
    return EXIT.NOT_MERGEABLE;
  }
  return mergeIfReady(pr, io);
}

function mergeIfReady(pr: QueuePull, io: QueueIo): number {
  const why = refusalFor(pr);
  if (why) {
    io.err(`REFUSING to merge #${pr.number}: ${why}\n`);
    return EXIT.NOT_MERGEABLE;
  }
  return mergeAndCheckOrphans(pr, io);
}

/**
 * `--merge=<n>` AND `--merge <n>` MUST DO THE SAME THING (#178).
 *
 * `--event=`, `--base=`, `--only=`, `--worker=`, `--ref=` are all equals-joined -- that is this repo's
 * dominant CLI convention -- but this file's own hand-rolled parser matched only the space-separated
 * form. The equals form was silently accepted (it is a known flag) and then ignored, so
 * `--merge=156` fell through to the LIST branch and exited 0 having merged nothing. This is on the
 * highest-consequence CLI in the repo: a caller who types the convention every other command here uses
 * gets a listing, reads it as "nothing to merge", and nothing anywhere says a merge did not happen.
 *
 * Note the class: `refuseUnknownFlags` (a different file) closed *an unknown flag is discarded and the
 * default runs*. This is *a KNOWN flag in a valid shape is discarded and the default runs* -- the same
 * failure, one step past the guard built for it. A flag-name guard cannot see this; only reading the
 * value in both shapes can.
 *
 * @param argv the command line, as `process.argv` gives it
 */
export function wantedPrNumber(argv: string[]): string | null {
  const equalsForm = argv.find((argument) => argument.startsWith("--merge="));
  if (equalsForm) return equalsForm.slice("--merge=".length);
  const spaceIndex = argv.indexOf("--merge");
  return spaceIndex === -1 ? null : (argv[spaceIndex + 1] ?? null);
}

/**
 * Merges, then checks the branch was fully absorbed BEFORE deciding whether to delete it -- never
 * `gh pr merge --delete-branch` in one call, which deletes the one piece of evidence that could show a
 * later commit was left behind. Every check is recorded, clean or not, for the same reason #201 records
 * agreement as well as disagreement: an absent line here would be indistinguishable from "never checked".
 * A failure after the merge is caught and reported as a merge that stands, because an uncaught error would exit 1, the code for a PR that did not merge.
 *
 * @param pr the pull request to merge
 * @param pr.number the pull request's number
 * @param pr.headRefName the branch the pull request was opened from
 * @param io the injected reads, writes and output
 * @returns the exit code
 */
function mergeAndCheckOrphans(pr: PullToMerge, io: QueueIo): number {
  io.out(reads.mergeQueuedPull({ number: pr.number }));
  return checkOrphansOrReport(pr, io);
}

function checkOrphansOrReport(pr: PullToMerge, io: QueueIo): number {
  try {
    return checkOrphansAfterMerge(pr, io);
  } catch (error) {
    io.err(`#${pr.number} MERGED -- \`gh pr merge\` succeeded, and that is not undone -- but the step after it failed: `
      + `${(error as Error).message}. The orphaned-branch record for \`${pr.headRefName}\` was NOT written, `
      + "and the branch was NOT checked for commits the merge left behind, or deleted. Check it by hand: "
      + `gh api repos/${REPO}/compare/main...${pr.headRefName} --jq .ahead_by\n`);
    return EXIT.MERGED_THEN_STEP_FAILED;
  }
}

/**
 * #1482: everything AFTER the merge landed -- the compare, the orphaned-branch record, and the branch deletion.
 * @param pr the pull request that has just merged
 * @param pr.number the pull request's number
 * @param pr.headRefName the branch the pull request was opened from
 * @param io the injected reads, writes and output
 * @param io.append the appender for the orphaned-branch log
 * @param io.logPath the path of the orphaned-branch log
 * @param io.err where warnings and errors are written
 */
function checkOrphansAfterMerge(pr: PullToMerge, { append, logPath, err }: QueueIo): number {
  const orphaned = orphanedAfterMerge(pr);
  appendJsonl(logPath(), orphanRecord(pr, orphaned), append);
  if (orphaned === null || orphaned.count > 0) return keepBranch(pr, orphaned, err);
  deleteBranchOrReport(pr, err);
  return EXIT.DONE;
}

function orphanedAfterMerge(pr: PullToMerge): ReturnType<typeof orphanedCommitsFrom> {
  const compareResult = lookup(() => reads.compareWithMain({ repo: REPO, branch: pr.headRefName }));
  return orphanedCommitsFrom(compareResult);
}

function keepBranch(pr: PullToMerge, orphaned: ReturnType<typeof orphanedCommitsFrom>, error: QueueIo["err"]): number {
  if (orphaned === null) {
    error(`could not verify \`${pr.headRefName}\` was fully absorbed by #${pr.number} -- `
      + "leaving the branch undeleted rather than guessing.\n");
  } else {
    error(`WARNING: \`${pr.headRefName}\` has ${orphaned.count} commit(s) beyond what `
      + `#${pr.number} just merged. NOT deleting it -- someone pushed to this branch after its own PR, `
      + "and that work needs its own PR before the branch goes away:\n"
      + orphaned.commits.map((c) => `  ${c.sha.slice(0, 10)} ${c.message}`).join("\n") + "\n");
  }
  return EXIT.DONE;
}

function deleteBranchOrReport(pr: PullToMerge, error_: QueueIo["err"]): void {
  try {
    reads.deleteBranchOf({ repo: REPO, branch: pr.headRefName });
  } catch (error) {
    error_(`merged #${pr.number} cleanly, but could not delete \`${pr.headRefName}\`: `
      + `${(error as Error).message}\n`);
  }
}

/**
 * Each lookup returns null on failure rather than an empty answer -- "could not ask" is not "found nothing".
 * @template T
 * @param function_ the read to attempt
 */
function lookup<T>(function_: LookupRead<T>): T | null {
  try {
    return function_();
  } catch (error) {
    void error;
    return null;
  }
}
