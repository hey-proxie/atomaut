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
 * NO `gh`, `git`, `claude` OR `codex` CALL IS MADE IN THIS FILE: they are `RunEvalDeps`, supplied by `scripts/run-eval.ts`, and the tests hand in fakes.
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installSkill, REVIEWER_EFFORT, REVIEWER_MODEL, verdictOf } from "../review/review-eval.ts";
import type { Label } from "../review/review-eval.types.ts";
import { filesOutside, readDiff, similarity } from "../run-eval/diff-score.ts";
import { offlineEnv, PULL_BODY_FILE, writeStandIns, type Git, cloneAt } from "../run-eval/sandbox.ts";
import { compareTable } from "../run-eval/compare.ts";
import { localReviewsOf } from "../run-eval/local-review.ts";
import { barText, feedbackRoundTokens } from "../run-eval/pre-review-bar.ts";
import { DEFAULT_TEST, type EvalEntry } from "../run-eval/set.ts";
import { loadRun, setNameOf, storeRun, type Stopped } from "../run-eval/store.ts";
import { evalBrief, evalSettings, resultOf, tokensOfResult, workerArgs, type HostBrief, type Place } from "../run-eval/worker.ts";
import { type SchemaEntry } from "../ticket-mode/config-schema/config-schema.ts";
import { latestOutcomes, readOutcomes } from "../ticket-mode/outcomes/outcome-record.ts";
import { type Ticket } from "../ticket-mode/ticket-source/source.ts";
import { BRIEF_FILE, type ParentTicket } from "../ticket-mode/worker-files/worker-files.ts";
import { firstLine, refuse, twoRuns, type TwoRuns } from "../run-eval/command-line.ts";
import { askedRun, type StoreOptions } from "../run-eval/asked-run.ts";
import { report, type Scores, type TicketResult } from "../run-eval/score-table.ts";

export { parseArgs, USAGE } from "../run-eval/command-line.ts";
export { SETS_DIR, setFile, type StoreOptions } from "../run-eval/asked-run.ts";
export { report, stoppedLine, type Scores, type TicketResult } from "../run-eval/score-table.ts";

/** What the eval reads and runs. Every one is read-only toward the tracker and the code host. */
export type RunEvalDeps = Readonly<{
  /** The ticket, and its attachments downloaded into `dir`; and its parent with the parent's attachments (under `dir/parent`), or null when it has none. */
  readTicket: (key: string, dir: string) => Promise<{ ticket: Ticket; attachments: readonly string[]; parent: ParentTicket | null }>;
  /** The merged pull request's diff, its base to its head. */
  readMergedDiff: (repo: string, number: number) => string;
  /** Where the history of `repo` up to `sha` is fetched from: the host's checkout when it holds `sha`, else the repository's URL. */
  sourceOf: (repo: string, sha: string) => string;
  git: Git;
  /** Run the headless worker, `claude` with `args` in `cwd`, and return what it printed. */
  work: (opts: { cwd: string; args: readonly string[]; env: Record<string, string> }) => Promise<string>;
  /** Run a shell command in `cwd`; true when it exits 0. */
  test: (opts: { cwd: string; command: string; env: Record<string, string> }) => Promise<boolean>;
  /** Ask the reviewer, working in `cwd`, and return its last message (`review-eval.ts`'s `review`). */
  review: (opts: { cwd: string; prompt: string; model: string; effort: string }) => Promise<string>;
  /** The program the pre-PR review's stand-in runs (`scripts/eval-review-local.ts` under this node), the ticket's folder and record named after it, then the worker's own arguments. */
  reviewer: readonly string[];
  host: HostBrief;
  env: Readonly<Record<string, string | undefined>>;
  now: () => number;
}>;



/** The model and effort the worker runs with, and the directory each ticket's throwaway folder is made under. */
export type RunOptions = Readonly<{ model: string; effort: string; workDir: string }>;

/**
 * The repository's name without its owner, which is the clone's name in the brief, as the host's `clones` name it. PURE.
 * @param repo the repository, as `owner/name`
 */
const nameOf = (repo: string): string => repo.replace(/^[^/]+\//, "");

/** A ticket's throwaway folder: the worker's places, and the eval's own bare origin, record of stand-in calls, empty `gh` configuration and the host file that does not exist. */
type EvalPlace = Place & Readonly<{ dir: string; origin: string; record: string; ghConfig: string; noHost: string }>;

/**
 * The tree the worker left: its worktree under the folder, or the clone itself when it made none.
 * @param place the ticket's places
 * @param repo the repository, as `owner/name`
 */
const treeOf = (place: Place, repo: string): string => (existsSync(join(place.folder, nameOf(repo))) ? join(place.folder, nameOf(repo)) : place.clones[nameOf(repo)]);

/** Where a failed worker's output is kept, beside its stand-ins' record, so why it failed (a spent allowance, say) can be read after the run. */
export const WORKER_FAILED_FILE = "worker-failed.txt";

const UNKNOWN: Scores = { tests: null, verdict: null, similarity: null, outside: [], tokens: null, wallMs: 0 };

type Io = Readonly<{ out?: (text: string) => void; err?: (text: string) => void }>;

/** What `main` is handed: the board's saved model and effort, the directories, the store, the key's schema, and the output streams. */
type MainSetup = {
  defaults: { model: string; effort: string }; workDir?: string; setsDir?: string; store: StoreOptions; schema: readonly SchemaEntry[];
} & Io;

/**
 * The command. Returns the exit code: 0 when every ticket ran (whatever it scored), 1 when the token cap stopped the run, 2 a refusal. `defaults` are the board's saved model and
 * effort. A run of the whole set is stored by its set, sha and key; one with `--only` is not, since it would stand for the set. A run already stored is refused unless `--replace`,
 * before any ticket starts, so a second run is never spent by accident.
 * @param argv the command line's arguments
 * @param deps what the eval reads and runs
 * @param setup the board's saved model and effort, the directories, the store, the key's schema and the output streams
 */
export async function main(argv: readonly string[], deps: RunEvalDeps, setup: MainSetup): Promise<number> {
  const { defaults, out = (text: string) => process.stdout.write(text), err = (text: string) => process.stderr.write(text), workDir, store } = setup;
  const asked = askedRun(argv, setup);
  if (typeof asked === "string") return refuse(err, asked);
  const run = runOptionsOf(asked.options, defaults, workDir);
  const { results, stopped } = await runSet({ chosen: asked.chosen, deps, run, tokenCap: store.tokenCap });
  out(report(results, { ...run, set: asked.name, key: asked.key, stopped }));
  if (asked.only !== undefined) out("not stored: --only runs part of the set\n");
  else out(`stored at ${storeRun(store.resultsDir, { v: 1, set: setNameOf(asked.name), ...store.revision, key: asked.key, model: run.model, effort: run.effort, at: deps.now(), stopped, results })}\n`);
  return stopped === null ? 0 : 1;
}

/** The board's saved model and effort a run falls back to when `--model` or `--effort` names none. */
type Defaults = Readonly<{ model: string; effort: string }>;

/**
 * The run's model and effort -- what `--model` and `--effort` name, else the board's saved defaults -- and the directory its throwaway folders are made under:
 * `--work-dir` when it is given, else the system's temporary directory. PURE.
 * @param options the parsed arguments
 * @param defaults the board's saved model and effort
 * @param workDir the directory the caller asked for, or `undefined` for the system's temporary directory
 */
function runOptionsOf(options: ReadonlyMap<string, string>, defaults: Defaults, workDir: string | undefined): RunOptions {
  return { model: options.get("model") ?? defaults.model, effort: options.get("effort") ?? defaults.effort, workDir: workDir ?? mkdtempSync(join(tmpdir(), "run-eval-")) };
}

/** What one run of the tickets works with: the tickets in order, what the eval reads and runs, the run's options, and the token cap. */
type SetWork = { chosen: readonly EvalEntry[]; deps: RunEvalDeps; run: RunOptions; tokenCap: number };

/**
 * The tickets of `chosen` worked in order until the token cap is reached before the next would start. Unknown tokens count as none, and the report says how many were unknown.
 * @param work the tickets and what works them
 */
async function runSet(work: SetWork): Promise<{ results: TicketResult[]; stopped: Stopped | null }> {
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
 * @param deps what the eval reads and runs
 * @param options the model, the effort and the directory the throwaway folders are made under
 */
export async function evaluateTicket(entry: EvalEntry, deps: RunEvalDeps, options: RunOptions): Promise<TicketResult> {
  const made = placeOrFailure(entry, options.workDir);
  if ("failure" in made) return { entry, scores: UNKNOWN, notes: [`making its folder failed: ${made.failure}`], dir: "" };
  return scoreIn({ entry, deps, options, place: made });
}

/**
 * The ticket's throwaway folder and the places in it, or why its folder could not be made.
 * @param entry the ticket and its repository
 * @param workDir the directory the folder is made under
 */
function placeOrFailure(entry: EvalEntry, workDir: string): EvalPlace | { failure: string } {
  try {
    return placeFor(entry, workDir);
  } catch (error) {
    return { failure: firstLine(error) };
  }
}

/**
 * The ticket's throwaway folder and the places in it.
 * @param entry the ticket and its repository
 * @param workDir the directory the folder is made under
 */
function placeFor(entry: EvalEntry, workDir: string): EvalPlace {
  const dir = mkdtempSync(join(workDir, `${entry.ticket}-`));
  const place = { dir, folder: join(dir, "folder"), ticketDir: join(dir, "ticket"), clones: { [nameOf(entry.repo)]: join(dir, "clone") }, standIns: join(dir, "bin"),
    origin: join(dir, "origin.git"), record: join(dir, "record"), ghConfig: join(dir, "gh-config"), noHost: join(dir, "no-host.json") };
  for (const made of [place.folder, place.ticketDir, place.ghConfig]) mkdirSync(made, { recursive: true });
  return place;
}

/** What one ticket's worker is run with: the ticket, what the eval reads and runs, the run's options and the ticket's folder. */
type WorkerRun = { entry: EvalEntry; deps: RunEvalDeps; options: RunOptions; place: EvalPlace };
/** What a worker's run came to: its tokens and wall time, and a note when it failed. */
type Worked = { tokens: number | null; wallMs: number; note?: string };
/** What scoring the worker's tree takes: the ticket's run, its notes so far, the merged pull request's diff, and the worker's run. */
type CheckIn = { work: WorkerRun; notes: string[]; merged: string; run: Worked };
/** What the reviewer is asked about: what the eval runs, the ticket's folder, the worker's tree and its diff. */
type ReviewIn = { deps: RunEvalDeps; place: EvalPlace; tree: string; diff: string };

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
  const cloned = merged !== null && (await attempt(notes, "the clone", () => (cloneAt(deps.git, { source: deps.sourceOf(entry.repo, entry.baseSha), sha: entry.baseSha, origin: place.origin, clone: place.clones[nameOf(entry.repo)] }), true))) === true;
  const prepared = cloned && (await attempt(notes, "reading the ticket", () => prepareWorker(work).then(() => true))) === true;
  return merged !== null && prepared ? merged : null;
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
  const tests = await attempt(notes, "the tests", () => work.deps.test({ cwd: tree, command: work.entry.test ?? DEFAULT_TEST, env: offlineEnv(work.deps.env, work.place) }));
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
async function attempt<T>(notes: string[], what: string, run: () => T | Promise<T>): Promise<T | null> {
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
async function reviewOf(review: ReviewIn): Promise<{ verdict: Label | null; note?: string }> {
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

/** What the reviewer's prompt names: the ticket's file, the diff's file, and the pull request's body file or null. */
type PromptFields = { ticket: string; diff: string; pullRequest: string | null };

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
    const stdout = await deps.work({ cwd: place.folder, args: workerArgs({ name: `eval-${entry.ticket}`, model: options.model, effort: options.effort, ticketDir: place.ticketDir }), env: offlineEnv(deps.env, place) });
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
  const { stdout: printed, stderr } = error as { stdout?: unknown; stderr?: unknown };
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
  if (result?.is_error === true && typeof result.result === "string" && result.result.trim() !== "") return result.result.trim().split("\n")[0];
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

/** The output streams a command writes to, and the results directory a `compare` reads. */
type CompareSetup = { resultsDir: string } & Io;

/**
 * `compare --set <name> <A> <B>`: the two stored runs side by side. Returns 0, or 2 when a run cannot be read.
 * @param argv the command line's arguments
 * @param setup the results directory and the output streams
 */
export function compareMain(argv: readonly string[], setup: CompareSetup): number {
  const { resultsDir, out = (text: string) => process.stdout.write(text), err = (text: string) => process.stderr.write(text) } = setup;
  const runs = twoRuns(argv, "compare");
  if (typeof runs === "string") return refuse(err, runs);
  return compareCode(runs, { resultsDir, out, err });
}

function compareCode(runs: TwoRuns, place: { resultsDir: string; out: (text: string) => void; err: (text: string) => void }): number {
  try {
    place.out(compareTable(loadRun(place.resultsDir, runs.name, runs.refs[0]), loadRun(place.resultsDir, runs.name, runs.refs[1])));
    return 0;
  } catch (error) {
    return refuse(place.err, `REFUSED: ${firstLine(error)}`);
  }
}

/** Where a `bar` reads the two runs and the outcome log, and where it writes. */
type BarSetup = { resultsDir: string; outcomesFile: string } & Io;
/** What a `bar` judges: the text it prints, and whether the bar is met. */
type BarJudgement = { text: string; met: boolean };
/** Where a `bar`'s verdict is printed and refused, once the arguments are read. */
type BarPlace = { resultsDir: string; outcomesFile: string; out: (text: string) => void; err: (text: string) => void };

/**
 * `bar --set <name> <off> <on>` (A11-440): a run with `tickets.localReview` off and one with it on, at one sha, against the epic's bar, a better first-pass verdict for reviewer tokens no more
 * than the feedback rounds it saves, each round costed at the median of the board's outcome log (`outcomesFile`). Returns 0 when the bar is met, 1 when it is not, 2 when it is refused.
 * @param argv the command line's arguments
 * @param setup the results directory, the outcome log and the output streams
 */
export function barMain(argv: readonly string[], setup: BarSetup): number {
  const { resultsDir, outcomesFile, out = (text: string) => process.stdout.write(text), err = (text: string) => process.stderr.write(text) } = setup;
  const runs = twoRuns(argv, "bar");
  if (typeof runs === "string") return refuse(err, runs);
  return barCode(runs, { resultsDir, outcomesFile, out, err });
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
 * @param resultsDir the results directory
 * @param outcomesFile the outcome log
 */
function barJudgement(runs: TwoRuns, resultsDir: string, outcomesFile: string): BarJudgement {
  const roundTokens = feedbackRoundTokens(latestOutcomes(readOutcomes(outcomesFile)));
  return barText(loadRun(resultsDir, runs.name, runs.refs[0]), loadRun(resultsDir, runs.name, runs.refs[1]), roundTokens);
}

/**
 * Prints the bar's judgement, and returns 0 when the bar is met, 1 when it is not.
 * @param judgement the judgement's text, and whether the bar is met
 * @param out where the text is written
 */
function finishBar(judgement: BarJudgement, out: (text: string) => void): number {
  const { text, met } = judgement;
  out(text);
  return met ? 0 : 1;
}
