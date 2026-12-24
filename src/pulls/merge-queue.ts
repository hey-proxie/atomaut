#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: refuse any route onto main other than the open-PR merge queue
/**
 * The queue is the open pull requests, and nothing else merges.
 * It never runs `git merge` and never pushes: landing a PR is `gh pr merge`, which cannot merge a branch that has no PR and refuses one whose checks are not green.
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { gitCommonDir } from "./merge-guard.ts";
import { delegates } from "../plugins/rows.ts";
import { REPO } from "../project/project-identity.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { newestPerName } from "../ci/newest-check-run.ts";
import type { QueuePull } from "../plugins/contracts/code-host-rows.ts";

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
export type QueueIo = { append: (path: string, data: string) => void, logPath: () => string, out: (text: string) => void, err: (text: string) => void };

const reads = delegates("openPullsForQueue", "mergeQueuedPull", "compareWithMain", "deleteBranchOf");

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}

/**
 * Runs the queue only when this file is the entry point, so importing it runs nothing.
 * A test that imports the module to call `refusalFor` would otherwise run the queue, exit, and pass having checked nothing.
 * The check compares `pathToFileURL(...).href`, because string concatenation never matches a path containing a space.
 */
function main() {
  refuseUnknownFlags(["--merge"], { entry: import.meta.url, command: "node packages/agent-org/src/pulls/merge-queue.ts" });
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
  out = (text) => { process.stdout.write(text); }, err = (text) => { process.stderr.write(text); } }: { argv: string[]; } & Partial<QueueIo>): number {
  const wanted = wantedPrNumber(argv);
  const read = readOpenPulls(err);
  if (read === null) return EXIT.CANNOT_TELL;
  return queueAnswer({ prs: read.prs, wanted, io: { append, logPath, out, err } });
}

function readOpenPulls(err: QueueIo["err"]): Readonly<{ prs: QueuePull[] }> | null {
  try {
    return { prs: reads.openPullsForQueue() };
  } catch (error) {
    err(`could not ask GitHub for the queue: ${(error as Error).message}\n`);
    return null;
  }
}

function queueAnswer({ prs, wanted, io }: Readonly<{ prs: QueuePull[]; wanted: string | null; io: QueueIo }>): number {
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

function mergeWanted({ prs, wanted, io }: Readonly<{ prs: QueuePull[]; wanted: string; io: QueueIo }>): number {
  const pr = prs.find((p: { number: number; }) => String(p.number) === wanted);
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
 * Why a PR may not be merged, or null when it may.
 *
 * MERGEABLE and the check rollup are separate questions and both must be asked: a PR can be free of
 * conflicts and still failing, and it can be green and still conflicting. Reporting one as the other is
 * how "it looked ready" happens.
 * Only the newest run per check name counts, because the raw rollup keeps superseded runs, and a replaced failing run would block a green PR.
 * No checks at all is not green: a PR with no run cannot be told from one whose workflow never triggered.
 *
 * @param pr the pull request as the queue reads it
 * @param pr.number the pull request's number
 * @param pr.mergeable GitHub's mergeability: CONFLICTING, UNKNOWN or MERGEABLE
 * @param pr.mergeStateStatus GitHub's merge state
 * @param pr.isDraft whether the pull request is a draft
 * @param pr.statusCheckRollup the checks on its head, superseded runs included
 */
export function refusalFor(pr: {
        number: number; mergeable: string; mergeStateStatus: string; isDraft: boolean;
        statusCheckRollup?: { conclusion?: string; name?: string; }[] | null;
    }): string | null {
  if (pr.isDraft) return "draft";
  if (pr.mergeable === "CONFLICTING") return "conflicts with main — its OWNER rebases it, not the dispatcher";
  if (pr.mergeable === "UNKNOWN") return "GitHub has not computed mergeability yet — ask again in a moment";
  return checksRefusal(pr.statusCheckRollup ?? []);
}

function checksRefusal(rollup: { conclusion?: string; name?: string; }[]): string | null {
  const checks = newestPerName(rollup);
  if (checks.length === 0) return "no checks have run — a PR with no run is not a green PR";
  const bad = checks.filter((c) => c.conclusion && !["SUCCESS", "NEUTRAL", "SKIPPED"].includes(c.conclusion));
  if (bad.length > 0) return `checks failing: ${bad.map((c) => c.name ?? "?").join(", ")}`;
  const pending = checks.filter((c) => !c.conclusion);
  if (pending.length > 0) return `${pending.length} check(s) still running`;
  return null;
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
  const equalsForm = argv.find((arg) => arg.startsWith("--merge="));
  if (equalsForm) return equalsForm.slice("--merge=".length);
  const spaceIndex = argv.indexOf("--merge");
  return spaceIndex === -1 ? null : (argv[spaceIndex + 1] ?? null);
}

export function orphanedBranchLogPath() {
  return `${gitCommonDir()}/orphaned-branch-log.jsonl`;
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
function mergeAndCheckOrphans(pr: { number: number; headRefName: string; }, io: QueueIo): number {
  io.out(reads.mergeQueuedPull({ number: pr.number }));
  return checkOrphansOrReport(pr, io);
}

function checkOrphansOrReport(pr: { number: number; headRefName: string; }, io: QueueIo): number {
  try {
    return checkOrphansAfterMerge(pr, io);
  } catch (cause) {
    io.err(`#${pr.number} MERGED -- \`gh pr merge\` succeeded, and that is not undone -- but the step after it failed: `
      + `${(cause as Error).message}. The orphaned-branch record for \`${pr.headRefName}\` was NOT written, `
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
function checkOrphansAfterMerge(pr: { number: number; headRefName: string; }, { append, logPath, err }: QueueIo): number {
  const orphaned = orphanedAfterMerge(pr);
  appendJsonl(logPath(), orphanRecord(pr, orphaned), append);
  if (orphaned === null || orphaned.count > 0) return keepBranch(pr, orphaned, err);
  deleteBranchOrReport(pr, err);
  return EXIT.DONE;
}

function orphanedAfterMerge(pr: { number: number; headRefName: string; }): ReturnType<typeof orphanedCommitsFrom> {
  const compareResult = lookup(() => reads.compareWithMain({ repo: REPO, branch: pr.headRefName }));
  return orphanedCommitsFrom(compareResult);
}

function orphanRecord(pr: { number: number; headRefName: string; }, orphaned: ReturnType<typeof orphanedCommitsFrom>) {
  return {
    prNumber: pr.number, branch: pr.headRefName, at: new Date().toISOString(),
    orphanedCommitCount: orphaned?.count ?? null,
  };
}

function keepBranch(pr: { number: number; headRefName: string; }, orphaned: ReturnType<typeof orphanedCommitsFrom>, err: QueueIo["err"]): number {
  if (orphaned === null) {
    err(`could not verify \`${pr.headRefName}\` was fully absorbed by #${pr.number} -- `
      + "leaving the branch undeleted rather than guessing.\n");
  } else {
    err(`WARNING: \`${pr.headRefName}\` has ${orphaned.count} commit(s) beyond what `
      + `#${pr.number} just merged. NOT deleting it -- someone pushed to this branch after its own PR, `
      + "and that work needs its own PR before the branch goes away:\n"
      + orphaned.commits.map((c) => `  ${c.sha.slice(0, 10)} ${c.message}`).join("\n") + "\n");
  }
  return EXIT.DONE;
}

function deleteBranchOrReport(pr: { number: number; headRefName: string; }, err: QueueIo["err"]): void {
  try {
    reads.deleteBranchOf({ repo: REPO, branch: pr.headRefName });
  } catch (error) {
    err(`merged #${pr.number} cleanly, but could not delete \`${pr.headRefName}\`: `
      + `${(error as Error).message}\n`);
  }
}

/**
 * Never a silent no-op -- the record is the point, exactly like #201's disagreement log.
 * @param path the orphaned-branch log file
 * @param entry the record, written as one JSON line
 * @param append the appender, `appendFileSync` by default
 */
function appendJsonl(path: string, entry: object, append: (path: string, data: string) => void = appendFileSync) {
  try {
    append(path, `${JSON.stringify(entry)}\n`);
  } catch (error) {
    throw new Error(`could not write the orphaned-branch log at ${path}: `
      + `${(error as Error).message}`, { cause: error });
  }
}

/**
 * A BRANCH'S POST-MERGE COMMITS ARE INVISIBLE, AND THE EVIDENCE THAT WOULD CATCH IT CAN ITSELF VANISH (#152).
 *
 * Found recovering #123: commit `23a2a3e2` on `agent/ci-rebuild` added real test coverage, but it landed
 * on that branch AFTER PR #109 had already merged an earlier point of it. Nobody decided against the
 * commit; it fell down the gap between "this branch's PR merged" and "this branch stopped moving". The
 * obvious after-the-fact check -- `git log origin/<branch> --not origin/main` -- caught nothing on a
 * second run, because the branch ref had ALREADY moved (a force-push, a reset, or `--delete-branch`
 * itself), erasing the exact evidence it needs. **The check is only useful run SOON after a merge, not as
 * a standing audit of history.**
 *
 * So this checks at THE ONE POINT the evidence is guaranteed reachable: right after `gh pr merge`, before
 * the branch is deleted. `main` now contains everything the PR's head had; if the LIVE branch ref still
 * has commits `main` does not, something landed on it that this merge never absorbed. `ahead_by` from
 * `compare/main...<branch>` is that fact, asked of GitHub directly -- no local fetch of an arbitrary
 * contributor's branch required.
 *
 * @param compareResult the compare answer from GitHub, or null when it could not be read
 * @returns null means INCONCLUSIVE
 */
export function orphanedCommitsFrom(compareResult: { ahead_by?: number; commits?: { sha: string; commit?: { message?: string; }; }[]; } | null): { count: number; commits: { sha: string; message: string; }[]; } | null {
  if (!compareResult || typeof compareResult.ahead_by !== "number") return null;
  return {
    count: compareResult.ahead_by,
    commits: (compareResult.commits ?? []).map((c) => (
      { sha: c.sha, message: String(c.commit?.message ?? "").split("\n")[0] }
    )),
  };
}

/**
 * Each lookup returns null on failure rather than an empty answer -- "could not ask" is not "found nothing".
 * @template T
 * @param fn the read to attempt
 */
function lookup<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch (error) {
    void error;
    return null;
  }
}
