// @ts-check
/**
 * module: the worker eval (A11-431) -- replays merged tickets through a headless worker with the current brief, model and effort, and scores what it made
 *
 * FOR EACH TICKET OF A SET (`run-eval/set.ts`) it makes a throwaway clone at the ticket's base sha (`run-eval/sandbox.ts`), writes the brief the board would write today
 * (`run-eval/worker.ts`), runs the worker headlessly with nothing able to leave the machine, and scores the tree the worker left:
 * - TESTS: whether the entry's test command passes in it (the atomaut default is `check:changed`, against the base sha as `origin/main`);
 * - VERDICT: the reviewer's, offline, as `review-eval.ts` asks it (the reviewer's model and effort, the `row-review` skill, a read-only sandbox), with the ticket as the spec;
 * - SIMILARITY and OUTSIDE: how close the worker's diff is to the merged pull request's, and the files it touched that the merged one did not (`run-eval/diff-score.ts`);
 * - TOKENS and WALL TIME of the worker's run.
 * Tests and the verdict come first in the table: similarity is a weak signal (the plan).
 *
 * A STEP THAT FAILS IS A SCORE, NEVER A SKIP: a ticket whose clone, worker, tests or review failed keeps a row, with what failed in its note, and counts against the totals.
 *
 * A RUN IS STORED by its set, the sha it ran from and the config key it set (`run-eval/store.ts`), and `compare` prints two stored runs side by side (`run-eval/compare.ts`). A
 * run may turn one switch of the host file on or off (`run-eval/key.ts`), and it stops before the next ticket once its tokens reach `tickets.evalTokenCap` (the epic's spend, Q4).
 * With `tickets.localReview` on, each ticket also keeps how many pre-PR reviews its worker ran and their tokens (`run-eval/local-review.ts`), and `bar` sets an off run against an on run
 * by the epic's bar for that key (`run-eval/pre-review-bar.ts`, A11-440).
 *
 * NO `gh`, `git`, `claude` OR `codex` CALL IS MADE IN THIS FILE: they are `RunEvalDependencies`, supplied by `scripts/run-eval.ts`, and the tests hand in fakes.
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { installSkill, REVIEWER_EFFORT, REVIEWER_MODEL, verdictOf } from "../review/review-eval.ts";
import { askedRun } from "../run-eval/asked-run.ts";
import { firstLine, refuse, twoRuns } from "../run-eval/command-line.ts";
import type { TwoRuns } from "../run-eval/command-line.types.ts";
import { compareTable } from "../run-eval/compare.ts";
import { filesOutside, readDiff, similarity } from "../run-eval/diff-score.ts";
import { localReviewsOf } from "../run-eval/local-review.ts";
import { barText, feedbackRoundTokens } from "../run-eval/pre-review-bar.ts";
import { cloneAt, offlineEnvironment, PULL_BODY_FILE, writeStandIns } from "../run-eval/sandbox.ts";
import type { Git } from "../run-eval/sandbox.types.ts";
import { report } from "../run-eval/score-table.ts";
import type { Scores, TicketResult } from "../run-eval/score-table.types.ts";
import { DEFAULT_TEST } from "../run-eval/set.ts";
import type { EvalEntry } from "../run-eval/set.types.ts";
import { loadRun, setNameOf, storeRun } from "../run-eval/store.ts";
import { evalBrief, evalSettings, resultOf, tokensOfResult, workerArguments } from "../run-eval/worker.ts";
import type { Place } from "../run-eval/worker.types.ts";
import { latestOutcomes, readOutcomes } from "../ticket-mode/outcomes/outcome-record.ts";
import { BRIEF_FILE } from "../ticket-mode/worker-files/worker-files.ts";
import type { BarJudgement, BarPlace, BarSetup, CheckIn, ComparePlace, CompareSetup, Defaults, ErroredRun, EvalPlace, MainSetup, OutputWriter, PlaceFailure, PromptFields, ReviewIn, ReviewOutcome, RunEvalDependencies, RunOptions, SetResult, SetWork, Step, Worked, WorkerRun } from "./run-eval.types.ts";
export { setFile, SETS_DIR } from "../run-eval/asked-run.ts";
export type { StoreOptions } from "../run-eval/asked-run.types.ts";
export { parseArguments as parseArgs, USAGE } from "../run-eval/command-line.ts";
export { report, stoppedLine } from "../run-eval/score-table.ts";
export type { Scores, TicketResult } from "../run-eval/score-table.types.ts";


/**
 * The repository's name without its owner, which is the clone's name in the brief, as the host's `clones` name it. PURE.
 * @param repository the repository, as `owner/name`
 */
const nameOf = (repository: string): string => repository.replace(/^[^/]+\//, "");

/**
 * The tree the worker left: its worktree under the folder, or the clone itself when it made none.
 * @param place the ticket's places
 * @param repository the repository, as `owner/name`
 */
const treeOf = (place: Place, repository: string): string => (existsSync(join(place.folder, nameOf(repository))) ? join(place.folder, nameOf(repository)) : place.clones[nameOf(repository)]);

/** Where a failed worker's output is kept, beside its stand-ins' record, so why it failed (a spent allowance, say) can be read after the run. */
export const WORKER_FAILED_FILE = "worker-failed.txt";

const UNKNOWN: Scores = { tests: null, verdict: null, similarity: null, outside: [], tokens: null, wallMs: 0 };

/**
 * The command. Returns the exit code: 0 when every ticket ran (whatever it scored), 1 when the token cap stopped the run, 2 a refusal. `defaults` are the board's saved model and
 * effort. A run of the whole set is stored by its set, sha and key; one with `--only` is not, since it would stand for the set. A run already stored is refused unless `--replace`,
 * before any ticket starts, so a second run is never spent by accident.
 * @param argv the command line's arguments
 * @param dependencies what the eval reads and runs
 * @param setup the board's saved model and effort, the directories, the store, the key's schema and the output streams
 */
export async function main(argv: readonly string[], dependencies: RunEvalDependencies, setup: MainSetup): Promise<number> {
  const { defaults, out = (text: string) => process.stdout.write(text), err: error = (text: string) => process.stderr.write(text), workDir, store } = setup;
  const asked = askedRun(argv, setup);
  if (typeof asked === "string") return refuse(error, asked);
  const run = runOptionsOf(asked.options, defaults, workDir);
  const { results, stopped } = await runSet({ chosen: asked.chosen, deps: dependencies, run, tokenCap: store.tokenCap });
  out(report(results, { ...run, set: asked.name, key: asked.key ?? undefined, stopped: stopped ?? undefined }));
  out(asked.only === undefined ? `stored at ${storeRun(store.resultsDir, { v: 1, set: setNameOf(asked.name), ...store.revision, key: asked.key, model: run.model, effort: run.effort, at: dependencies.now(), stopped, results })}\n` : "not stored: --only runs part of the set\n");
  return stopped === null ? 0 : 1;
}

/**
 * The run's model and effort -- what `--model` and `--effort` name, else the board's saved defaults -- and the directory its throwaway folders are made under:
 * `--work-dir` when it is given, else the system's temporary directory. PURE.
 * @param options the parsed arguments
 * @param defaults the board's saved model and effort
 * @param workDirectory the directory the caller asked for, or `undefined` for the system's temporary directory
 */
function runOptionsOf(options: ReadonlyMap<string, string>, defaults: Defaults, workDirectory: string | undefined): RunOptions {
  return { model: options.get("model") ?? defaults.model, effort: options.get("effort") ?? defaults.effort, workDir: workDirectory ?? mkdtempSync(join(tmpdir(), "run-eval-")) };
}

/**
 * The tickets of `chosen` worked in order until the token cap is reached before the next would start. Unknown tokens count as none, and the report says how many were unknown.
 * @param work the tickets and what works them
 */
async function runSet(work: SetWork): Promise<SetResult> {
  const { chosen, tokenCap } = work;
  const results: TicketResult[] = [];
  let spent = 0;
  for (const [at, entry] of chosen.entries()) {
    if (spent >= tokenCap) return { results, stopped: { ran: at, of: chosen.length, tokens: spent, cap: tokenCap, notStarted: chosen.slice(at).map(({ ticket }) => ticket) } };
    spent += await workOne(results, entry, work);
  }
  return { results, stopped: null };
}

/**
 * Works one ticket, keeps its result with the others, and returns the tokens it spent.
 * @param results the results so far, which this ticket's is added to
 * @param entry the ticket to work
 * @param work the tickets and what works them
 */
async function workOne(results: TicketResult[], entry: EvalEntry, work: SetWork): Promise<number> {
  const result = await evaluateTicket(entry, work.deps, work.run);
  results.push(result);
  return result.scores.tokens ?? 0;
}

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
 * The ticket's throwaway folder and the places in it, or why its folder could not be made.
 * @param entry the ticket and its repository
 * @param workDirectory the directory the folder is made under
 */
function placeOrFailure(entry: EvalEntry, workDirectory: string): EvalPlace | PlaceFailure {
  try {
    return placeFor(entry, workDirectory);
  } catch (error) {
    return { failure: firstLine(error) };
  }
}

/**
 * The ticket's throwaway folder and the places in it.
 * @param entry the ticket and its repository
 * @param workDirectory the directory the folder is made under
 */
function placeFor(entry: EvalEntry, workDirectory: string): EvalPlace {
  const directory = mkdtempSync(join(workDirectory, `${entry.ticket}-`));
  const place = { dir: directory, folder: join(directory, "folder"), ticketDir: join(directory, "ticket"), clones: { [nameOf(entry.repo)]: join(directory, "clone") }, standIns: join(directory, "bin"),
    origin: join(directory, "origin.git"), record: join(directory, "record"), ghConfig: join(directory, "gh-config"), noHost: join(directory, "no-host.json") };
  for (const made of [place.folder, place.ticketDir, place.ghConfig]) mkdirSync(made, { recursive: true });
  return place;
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
 * The reviewer's verdict on the worker's diff, or null with the reason.
 * @param review what the reviewer is asked with: the eval's dependencies, the ticket's folder, the worker's tree and its diff
 */
async function reviewOf(review: ReviewIn): Promise<ReviewOutcome> {
  const { deps, place, tree, diff } = review;
  if (diff.trim() === "") return { verdict: null, note: "no review: the worker changed nothing" };
  const diffFile = join(place.dir, "worker.patch");
  writeFileSync(diffFile, diff);
  const pullBody = join(place.record, PULL_BODY_FILE);
  installSkill(tree);
  const reply = await deps.review({ cwd: tree, prompt: ticketReviewPrompt({ ticket: join(place.dir, "ticket.md"), diff: diffFile, pullRequest: existsSync(pullBody) ? pullBody : null }), model: REVIEWER_MODEL, effort: REVIEWER_EFFORT });
  writeFileSync(join(place.dir, "review.md"), reply);
  const verdict = verdictOf(reply);
  return verdict === null ? { verdict, note: `no verdict in the review (kept at ${join(place.dir, "review.md")})` } : { verdict };
}

/**
 * The prompt the reviewer is given: `review-eval.ts`'s ask, with the ticket as the spec and the worker's pull request when it opened one. It states no expected verdict. PURE.
 * @param fields the file of the ticket, the file of the diff, and the file of the pull request's body or null
 */
export function ticketReviewPrompt(fields: PromptFields): string {
  const { ticket, diff, pullRequest } = fields;
  return [
    "Review a pull request with the `row-review` skill. This is an OFFLINE evaluation: post nothing, run no `gh` command and change nothing.",
    `- The ticket it is for (its acceptance criteria and Decisions are the spec): ${ticket}`,
    pullRequest === null ? "- No pull request body was written; judge the diff against the ticket." : `- The pull request (title and body): ${pullRequest}`,
    `- The diff, base to the worker's tree: ${diff}`,
    "- The worker's tree is the current directory, read-only: search it with `git grep` or `grep -rn`.",
    "No check was run for you; read the tests the change adds or relies on.",
    "Finish with one last line, exactly `VERDICT: convinced` or `VERDICT: not convinced`, and nothing after it.",
  ].join("\n");
}

/**
 * The worker's run, `claude` headless and offline in its prepared folder. Returns its tokens and wall time, and a note when it failed: a failed run is still scored.
 * @param work the ticket, what the eval reads and runs, the run's options and the ticket's folder
 */
async function runWorker(work: WorkerRun): Promise<Worked> {
  const { entry, deps, options, place } = work;
  const started = deps.now();
  try {
    const stdout = await deps.work({ cwd: place.folder, args: workerArguments({ name: `eval-${entry.ticket}`, model: options.model, effort: options.effort, ticketDir: place.ticketDir }), env: offlineEnvironment(deps.env, place) });
    return workerFinished(work, stdout, started);
  } catch (error) {
    return workerFailed(work, error, started);
  }
}

/**
 * A worker that printed its result: the result is kept in the record, and its tokens and wall time are the run's.
 * @param work the ticket, what the eval reads and runs, the run's options and the ticket's folder
 * @param stdout what the worker printed
 * @param started when the run began, in epoch milliseconds
 */
function workerFinished(work: WorkerRun, stdout: string, started: number): Worked {
  writeFileSync(join(work.place.record, "worker-result.json"), stdout);
  return { tokens: tokensOfResult(stdout), wallMs: work.deps.now() - started };
}

/**
 * A worker that exits non-zero may still have printed its result: its tokens were spent, and the token cap must count them. One killed for its time printed none, and is unknown.
 * @param work the ticket, what the eval reads and runs, the run's options and the ticket's folder
 * @param error what the run threw
 * @param started when the run began, in epoch milliseconds
 */
function workerFailed(work: WorkerRun, error: unknown, started: number): Worked {
  const { place, deps } = work;
  const { stdout: printed, stderr } = error as ErroredRun;
  const why = failureOf(printed, stderr);
  mkdirSync(place.record, { recursive: true });
  writeFileSync(join(place.record, WORKER_FAILED_FILE), `${typeof printed === "string" ? printed : ""}\n--- stderr ---\n${typeof stderr === "string" ? stderr : ""}`);
  return { tokens: typeof printed === "string" ? tokensOfResult(printed) : null, wallMs: deps.now() - started, note: `worker failed: ${firstLine(error)}${why === null ? "" : ` -- ${why}`}` };
}

/**
 * Why a worker failed, in one line, from what it printed: its result's error text (`claude -p` prints a usage limit that way), else the first line of its stderr; null when it said
 * neither. PURE.
 * @param stdout what the worker printed
 * @param stderr what the worker wrote to its error stream
 */
export function failureOf(stdout: unknown, stderr: unknown): string | null {
  const result = typeof stdout === "string" ? resultOf(stdout) : null;
  if (result?.is_error === true && typeof result.result === "string" && result.result.trim() !== "") return result.result.trim().split("\n", 1)[0];
  const said = typeof stderr === "string" ? stderr.split("\n").find((line) => line.trim() !== "") : undefined;
  return said === undefined ? null : said.trim();
}

/**
 * The worker's folder made ready: the ticket, its parent and their attachments read, its brief and settings written, and the stand-ins put in place.
 * @param work the ticket, what the eval reads and runs, the run's options and the ticket's folder
 */
async function prepareWorker(work: WorkerRun): Promise<void> {
  const { entry, deps, options, place } = work;
  const { ticket, attachments, parent } = await deps.readTicket(entry.ticket, place.ticketDir);
  writeFileSync(join(place.dir, "ticket.md"), `# ${ticket.key}: ${ticket.title}\n\n${ticket.description}\n`);
  writeFileSync(join(place.ticketDir, BRIEF_FILE), evalBrief({ ticket, attachments, parent, place, host: deps.host, repo: nameOf(entry.repo), now: deps.now() }));
  mkdirSync(join(place.folder, ".claude"), { recursive: true });
  writeFileSync(join(place.folder, ".claude", "settings.local.json"), `${JSON.stringify(evalSettings({ model: options.model, place, host: deps.host }), null, 2)}\n`);
  writeStandIns(place.standIns, { record: place.record, clones: place.clones, folder: place.folder, branch: ticket.branch,
    reviewer: [...deps.reviewer, "--ticket-dir", place.ticketDir, "--record", place.record] });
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

/**
 * `compare --set <name> <A> <B>`: the two stored runs side by side. Returns 0, or 2 when a run cannot be read.
 * @param argv the command line's arguments
 * @param setup the results directory and the output streams
 */
export function compareMain(argv: readonly string[], setup: CompareSetup): number {
  const { resultsDir, out = (text: string) => process.stdout.write(text), err: error = (text: string) => process.stderr.write(text) } = setup;
  const runs = twoRuns(argv, "compare");
  if (typeof runs === "string") return refuse(error, runs);
  return compareCode(runs, { resultsDir, out, err: error });
}

function compareCode(runs: TwoRuns, place: ComparePlace): number {
  try {
    place.out(compareTable(loadRun(place.resultsDir, runs.name, runs.refs[0]), loadRun(place.resultsDir, runs.name, runs.refs[1])));
    return 0;
  } catch (error) {
    return refuse(place.err, `REFUSED: ${firstLine(error)}`);
  }
}

/**
 * `bar --set <name> <off> <on>` (A11-440): a run with `tickets.localReview` off and one with it on, at one sha, against the epic's bar, a better first-pass verdict for reviewer tokens no more
 * than the feedback rounds it saves, each round costed at the median of the board's outcome log (`outcomesFile`). Returns 0 when the bar is met, 1 when it is not, 2 when it is refused.
 * @param argv the command line's arguments
 * @param setup the results directory, the outcome log and the output streams
 */
export function barMain(argv: readonly string[], setup: BarSetup): number {
  const { resultsDir, outcomesFile, out = (text: string) => process.stdout.write(text), err: error = (text: string) => process.stderr.write(text) } = setup;
  const runs = twoRuns(argv, "bar");
  if (typeof runs === "string") return refuse(error, runs);
  return barCode(runs, { resultsDir, outcomesFile, out, err: error });
}

/**
 * The bar's verdict, printed and turned into its exit code; a refusal when the results or the outcome log cannot be read.
 * @param runs the set and the two runs the bar compares
 * @param place the results directory, the outcome log, and the output streams
 */
function barCode(runs: TwoRuns, place: BarPlace): number {
  try {
    return finishBar(barJudgement(runs, place.resultsDir, place.outcomesFile), place.out);
  } catch (error) {
    return refuse(place.err, `REFUSED: ${firstLine(error)}`);
  }
}

/**
 * The bar's judgement of the two runs, with the feedback rounds costed at the outcome log's median.
 * @param runs the set and the two runs the bar compares
 * @param resultsDirectory the directory the stored runs are read from
 * @param outcomesFile the outcome log
 */
function barJudgement(runs: TwoRuns, resultsDirectory: string, outcomesFile: string): BarJudgement {
  const roundTokens = feedbackRoundTokens(latestOutcomes(readOutcomes(outcomesFile)));
  return barText(loadRun(resultsDirectory, runs.name, runs.refs[0]), loadRun(resultsDirectory, runs.name, runs.refs[1]), roundTokens);
}

/**
 * Prints the bar's judgement, and returns 0 when the bar is met, 1 when it is not.
 * @param judgement the judgement's text, and whether the bar is met
 * @param out where the text is written
 */
function finishBar(judgement: BarJudgement, out: OutputWriter): number {
  const { text, met } = judgement;
  out(text);
  return met ? 0 : 1;
}
