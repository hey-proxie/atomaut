/** ONE ticket, from its throwaway clone to its row of scores. A step that fails is a note and an unknown score, never a skip. */
import type { CheckIn, RunEvalDependencies, RunOptions, Step, WorkerRun } from "../readings/run-eval.types.ts";
import { firstLine } from "./command-line.ts";
import { filesOutside, readDiff, similarity } from "./diff-score.ts";
import { localReviewsOf } from "./local-review.ts";
import { cloneAt, offlineEnvironment } from "./sandbox.ts";
import type { Git } from "./sandbox.types.ts";
import type { Scores, TicketResult } from "./score-table.types.ts";
import { DEFAULT_TEST } from "./set.ts";
import type { EvalEntry } from "./set.types.ts";
import { nameOf, placeOrFailure, treeOf } from "./ticket-place.ts";
import { reviewOf } from "./ticket-review.ts";
import { prepareWorker, runWorker } from "./worker-run.ts";

const UNKNOWN: Scores = { tests: null, verdict: null, similarity: null, outside: [], tokens: null, wallMs: 0 };

/**
 * One ticket, start to scores. Never throws: a step that fails leaves its score unknown and says why in the notes, and a ticket whose folder cannot be made is a row of unknowns.
 * @param entry the ticket and its repository
 * @param dependencies what the eval reads and runs
 * @param options the model, the effort and the directory the throwaway folders are made under
 */
export async function evaluateTicket(entry: EvalEntry, dependencies: RunEvalDependencies, options: RunOptions): Promise<TicketResult> {
  const made = placeOrFailure(entry, options.workDir);
  if ("failure" in made) return { entry, scores: UNKNOWN, notes: [`making its folder failed: ${made.failure}`], dir: "" };
  return scoreIn({ entry, deps: dependencies, options, place: made });
}

/**
 * The steps of one ticket in its folder: read, clone, prepare, work, then score what the worker left.
 * @param work the ticket, what the eval reads and runs, the run's options and the ticket's folder
 */
async function scoreIn(work: WorkerRun): Promise<TicketResult> {
  const notes: string[] = [];
  const merged = await mergedWhenReady(work, notes);
  if (merged === null) return { entry: work.entry, scores: UNKNOWN, notes, dir: work.place.dir };
  const run = await runWorker(work);
  if (run.note !== undefined) notes.push(run.note);
  return checkWorker({ work, notes, merged, run });
}

/**
 * The merged pull request's diff, when the ticket's clone is made and its folder is ready; null otherwise. Each step that fails is a note.
 * @param work the ticket, what the eval reads and runs, the run's options and the ticket's folder
 * @param notes the ticket's notes, which a failed step is added to
 */
async function mergedWhenReady(work: WorkerRun, notes: string[]): Promise<string | null> {
  const { entry, deps, place } = work;
  const merged = await attempt(notes, "reading the merged diff", () => deps.readMergedDiff(entry.repo, entry.mergedPr));
  const isCloned = merged !== null && (await attempt(notes, "the clone", () => (cloneAt(deps.git, { source: deps.sourceOf(entry.repo, entry.baseSha), sha: entry.baseSha, origin: place.origin, clone: place.clones[nameOf(entry.repo)] }), true))) === true;
  const isPrepared = isCloned && (await attempt(notes, "reading the ticket", async () => { await prepareWorker(work); return true; })) === true;
  return merged !== null && isPrepared ? merged : null;
}

/**
 * The scores of what the worker left: its diff, its tests and the reviewer's verdict on the diff. A diff that could not be read leaves similarity, outside and the verdict
 * unknown: an empty one would read as a worker that changed nothing.
 * @param fields the ticket's run, its notes, the merged pull request's diff and the worker's run
 */
async function checkWorker(fields: CheckIn): Promise<TicketResult> {
  const { work, notes, merged, run } = fields;
  const tree = treeOf(work.place, work.entry.repo);
  const diff = await attempt(notes, "reading the worker's diff", () => workerDiff(work.deps.git, tree, work.entry.baseSha));
  const tests = await attempt(notes, "the tests", () => work.deps.test({ cwd: tree, command: work.entry.test ?? DEFAULT_TEST, env: offlineEnvironment(work.deps.env, work.place) }));
  const review = diff === null ? null : await attempt(notes, "the review", () => reviewOf({ deps: work.deps, place: work.place, tree, diff }));
  if (review?.note !== undefined) notes.push(review.note);
  const worker = diff === null ? null : readDiff(diff);
  const answer = readDiff(merged);
  return { entry: work.entry, notes, dir: work.place.dir, scores: { tests, verdict: review?.verdict ?? null, similarity: worker === null ? null : similarity(worker, answer), outside: worker === null ? [] : filesOutside(worker, answer), tokens: run.tokens, wallMs: run.wallMs,
    localReviews: localReviewsOf(work.place.record) } };
}

/**
 * One step of a ticket: its value, or null when it throws, in which case its note says what failed and why.
 * @param notes the ticket's notes
 * @param what what the step does, as its note names it
 * @param run the step
 */
async function attempt<T>(notes: string[], what: string, run: Step<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    notes.push(`${what} failed: ${firstLine(error)}`);
    return null;
  }
}

/**
 * Everything the worker changed from the base sha, committed or not, untracked files included.
 * @param git the git runner
 * @param tree the worker's tree
 * @param baseSha the base sha the worker started from
 */
function workerDiff(git: Git, tree: string, baseSha: string): string {
  git(["add", "--all"], tree);
  return git(["diff", "--cached", baseSha], tree);
}
