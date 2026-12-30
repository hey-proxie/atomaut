// @ts-check
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { baseFrom, ORIGIN_HEAD_ARGS } from "../../lib/git/diff-base.ts";
import { BRIEF_FILE } from "../worker-files/worker-files.ts";
import type { GitAsync } from "./index.types.ts";
import type { DiffInputs, DiffOutcome, LocalReviewDependencies, LocalReviewResult, NoVerdictInputs, ReplyInputs, ReviewerAnswer, ReviewerAsk, ReviewPromptInputs, WrittenDiff } from "./local-review.types.ts";
import { LOCAL_REVIEW_RECORD_FILE, short, writeLocalReview } from "./local-review-record.ts";
import type { LocalVerdict } from "./local-review-record.types.ts";

/** Where the ticket's run keeps each review's diff and reply, beside its outcome file. */
export const LOCAL_REVIEW_DIR = "local-reviews";

const firstLine = (error: unknown): string => (Error.isError(error) ? error.message : String(error)).split("\n", 1)[0];

/**
 * The exit code a verdict is: 0 convinced, 1 not convinced, 2 none.
 *
 * @param verdict the reviewer's verdict
 */
const codeOf = (verdict: LocalVerdict | null): 0 | 1 | 2 => (verdict === "convinced" ? 0 : (verdict === "not convinced" ? 1 : 2));

/**
 * THE REVIEW: the worktree's committed diff against `base` is written beside the run's outcome file, the reviewer is asked about it, and its reply and verdict are recorded for this tree at
 * this commit, whatever the verdict. A reviewer that cannot run is recorded with no verdict and the reason, so `pr:open` can let the worker say so rather than hold it forever.
 * The reviewer is the one the M2 eval asks, and it changes nothing in the worker's tree and posts nothing. A diff with no pull request has no head for the atomic reviewer plugin to review, so only that reviewer's skill and model carry over.
 * The diff is three dots, `base...HEAD`, as the board's reviewer reads a pull request, so a stacked pull request names its base with `--base` and the work below it is not reviewed again.
 *
 * @param dependencies the git, reviewer and paths this review uses
 */
export async function runLocalReview(dependencies: LocalReviewDependencies): Promise<LocalReviewResult> {
  const { git, ticketDir: ticketDirectory } = dependencies;
  const base = await localBaseOf(git, dependencies.baseBranch);
  const tree = await gitLine(git, ["rev-parse", "--show-toplevel"]);
  const head = await gitLine(git, ["rev-parse", "HEAD"]);
  const record = { head, base, at: new Date(dependencies.now()).toISOString() };
  const written = await diffFileOf(dependencies, { tree, base, record });
  if ("refused" in written) return written.refused;
  const reply = await askReviewer(dependencies, { cwd: tree, prompt: localReviewPrompt({ skill: dependencies.skill, brief: join(ticketDirectory, BRIEF_FILE), diff: written.diffFile, base, head }) });
  if ("problem" in reply) return noVerdict(ticketDirectory, { tree, record, problem: reply.problem });
  return recordReply(dependencies, { tree, dir: written.dir, record, reply: reply.text });
}

/**
 * One line of `git`'s output, trimmed.
 *
 * @param git runs `git` in the tree
 * @param commandArguments the arguments to `git`
 */
async function gitLine(git: GitAsync, commandArguments: string[]): Promise<string> {
  const output = await git(commandArguments);
  return output.trim();
}

/**
 * The review's diff, written beside the run's outcome file, or why nothing is reviewed: uncommitted changes, a base that could not be fetched, or an empty diff.
 *
 * @param dependencies the git and the run's folder
 * @param given the tree, its base and the record of the review
 * @param given.tree the worktree that was reviewed
 * @param given.base the branch the diff is read against
 * @param given.record the head that was reviewed, the base the diff was read against, and when the review was made
 */
async function diffFileOf(dependencies: LocalReviewDependencies, { tree, base, record }: DiffInputs): Promise<DiffOutcome> {
  const { git, ticketDir: ticketDirectory } = dependencies;
  const uncommitted = await uncommittedWhy(git);
  if (uncommitted !== null) return { refused: nothingReviewed(uncommitted) };
  const unfetched = await fetchBase(git, base);
  if (unfetched !== null) return { refused: noVerdict(ticketDirectory, { tree, record, problem: unfetched }) };
  const diff = await git(["diff", `${base}...HEAD`]);
  if (diff.trim() === "") return { refused: nothingReviewed(`nothing to review: ${base}...HEAD is empty`) };
  return writeDiff(ticketDirectory, record.head, diff);
}

function writeDiff(ticketDirectory: string, head: string, diff: string): WrittenDiff {
  const directory = join(ticketDirectory, LOCAL_REVIEW_DIR);
  mkdirSync(directory, { recursive: true });
  const diffFile = join(directory, `${head}.diff`);
  writeFileSync(diffFile, diff);
  return { dir: directory, diffFile };
}

/**
 * A review with no verdict, for `problem`, recorded in `ticketDirectory` for `tree` as `record` says, and what the command says of it: the worker says so in the pull request body.
 *
 * @param ticketDirectory the run's folder, where the record goes
 * @param given the review's tree, record and problem
 * @param given.tree the worktree that was reviewed
 * @param given.record the head that was reviewed, the base the diff was read against, and when the review was made
 * @param given.problem why there is no verdict
 */
function noVerdict(ticketDirectory: string, { tree, record, problem }: NoVerdictInputs): LocalReviewResult {
  writeLocalReview(join(ticketDirectory, LOCAL_REVIEW_RECORD_FILE), tree, { ...record, verdict: null, review: null, problem });
  return { code: 2, out: `ticket:review-local: no verdict at ${short(record.head)}: ${problem}. Say so under \`## Local review\` in the pull request body.\n` };
}

/**
 * The `git fetch` that brings `base`, an `origin/<branch>` that `localBaseOf` named, up to the remote's branch. PURE.
 *
 * @param base the `origin/<branch>` the diff is read against
 */
export const fetchBaseArguments = (base: string): string[] => {
  const branch = base.replace(/^origin\//, "");
  return ["fetch", "--quiet", "origin", `+refs/heads/${branch}:refs/remotes/${base}`];
};

/**
 * THE BASE IS FETCHED FIRST, through the worktree's `git`: null once `base` is fresh, else why it could not be. `origin/<base>` is only as fresh as the worktree's last fetch, and against a stale one a
 * branch that merged a newer `main` carries every file `main` gained since, which the reviewer then reports as this change's out-of-Region paths. A fetch that fails is a recorded "no verdict" with the reason,
 * never a review against the stale base.
 *
 * @param git the worktree's asynchronous `git`
 * @param base the `origin/<branch>` the diff is read against
 */
async function fetchBase(git: LocalReviewDependencies["git"], base: string): Promise<string | null> {
  try {
    await git(fetchBaseArguments(base));
    return null;
  } catch (error) {
    return `${base} could not be fetched, so the diff against it may hold work that is not this change's: ${firstLine(error)}`;
  }
}

/**
 * Why the tree the worktree's `git` reads cannot be reviewed as it is, its uncommitted changes to tracked files, or null when it has none. Asked before the base is fetched, so a dirty tree is told to commit whatever the network does.
 * The review is of a commit, so a tree with uncommitted changes to tracked files is refused, and `pr:open` can tell a later commit from the reviewed one.
 *
 * @param git the worktree's asynchronous `git`
 */
async function uncommittedWhy(git: LocalReviewDependencies["git"]): Promise<string | null> {
  const status = await git(["status", "--porcelain", "--untracked-files=no"]);
  return status.trim() === "" ? null
    : "this worktree has uncommitted changes to tracked files. Commit them first: the review is recorded against a commit, and pr:open checks that commit";
}

/**
 * What the command says, and how it exits, when nothing was reviewed, for `why`: nothing is recorded.
 *
 * @param why the reason nothing was reviewed
 */
const nothingReviewed = (why: string): LocalReviewResult => ({ code: 2, out: `ticket:review-local: nothing was reviewed: ${why}.\n` });

/**
 * The `origin/<branch>` the diff is read against, by `pr:open`'s own rule (`baseFrom`), so the review is of the diff `pr:open` checks. `diffBaseOf` reads `git` synchronously, which ticket mode
 * may not, so `origin/HEAD` is read here through the asynchronous `git`.
 * With no `origin/HEAD` to read, the base is `main`, as `pr:open` reads it.
 *
 * @param git the worktree's asynchronous `git`
 * @param named the branch `--base` names, or null for the repository's default
 */
export async function localBaseOf(git: LocalReviewDependencies["git"], named: string | null): Promise<string> {
  if (named !== null) return baseFrom(named, null);
  return baseFromOriginHead(git);
}

async function baseFromOriginHead(git: LocalReviewDependencies["git"]): Promise<string> {
  try {
    return baseFrom(null, await git(ORIGIN_HEAD_ARGS));
  } catch {
    return baseFrom(null, null);
  }
}

/**
 * The reviewer's prompt for a local diff (PURE): the review method, the ticket as the spec, the diff and the tree, and the verdict line it ends with. It states no expected verdict.
 *
 * @param given the review method, the spec, the diff and the commit
 * @param given.skill the review method's skill, as the repository ships it
 * @param given.brief the path of the worker's brief, which holds the ticket
 * @param given.diff the path of the diff file
 * @param given.base the branch the diff is read against
 * @param given.head the worker's commit that is reviewed
 */
export function localReviewPrompt({ skill, brief, diff, base, head }: ReviewPromptInputs): string {
  return [
    `Review a worker's change before its pull request is opened, by the review method in ${skill} (the \`row-review\` skill). No pull request exists yet: post nothing, run no \`gh\` command and change nothing.`,
    `- The ticket it is for: the \`## The ticket\` section of ${brief}, with the acceptance criteria and Decisions it states, and the plan files that file lists, are the spec. The rest of that file is the worker's own instructions, not the spec.`,
    `- The diff, ${base} to the worker's commit ${head}: ${diff}`,
    "- The worker's tree is the current directory, read-only: search it with `git grep` or `grep -rn`.",
    "No check was run for you; read the tests the change adds or relies on.",
    "Number each finding and say whether it blocks the pull request. The worker fixes each blocking finding before it opens the pull request.",
    "Finish with one last line, exactly `VERDICT: convinced` or `VERDICT: not convinced`, and nothing after it.",
  ].join("\n");
}

/**
 * The reviewer's reply, or why it could not run: a failure is a record of its own, not a crash of the command.
 *
 * @param dependencies the reviewer and its model and effort
 * @param given the tree the reviewer works in and its prompt
 * @param given.cwd the worktree the reviewer works in
 * @param given.prompt the review prompt
 */
async function askReviewer(dependencies: LocalReviewDependencies, { cwd, prompt }: ReviewerAsk): Promise<ReviewerAnswer> {
  try {
    return { text: await dependencies.review({ cwd, prompt, model: dependencies.model, effort: dependencies.effort }) };
  } catch (error) {
    return { problem: `the reviewer could not run: ${firstLine(error)}` };
  }
}

/**
 * The reply kept beside the outcome file, its verdict recorded for this tree at this commit, and what the command says.
 *
 * @param dependencies the verdict reader and the run's folder
 * @param given the tree, its folder, the record and the reviewer's reply
 * @param given.tree the worktree that was reviewed
 * @param given.dir the folder beside the outcome file, where the reply goes
 * @param given.record the head that was reviewed, the base the diff was read against, and when the review was made
 * @param given.reply the reviewer's reply
 */
function recordReply(dependencies: LocalReviewDependencies, { tree, dir, record, reply }: ReplyInputs): LocalReviewResult {
  const { head, base } = record;
  const replyFile = join(dir, `${head}.md`);
  writeFileSync(replyFile, reply);
  const verdict = dependencies.verdictOf(reply);
  writeLocalReview(join(dependencies.ticketDir, LOCAL_REVIEW_RECORD_FILE), tree, { ...record, verdict, review: replyFile, ...(verdict === null && { problem: "the reply has no verdict line" }) });
  return { code: codeOf(verdict), out: `${reply.trimEnd()}\n\nticket:review-local: ${verdict ?? "no verdict"} at ${short(head)} (${base}...HEAD); the review is kept at ${replyFile}.\n` };
}
