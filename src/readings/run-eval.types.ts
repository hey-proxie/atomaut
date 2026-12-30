import type { Ticket } from "../plugins/contracts/tracker-records.types.ts";
import type { Label } from "../review/review-eval/reply-verdict.types.ts";
import type { StoreOptions } from "../run-eval/asked-run.types.ts";
import type { Git } from "../run-eval/sandbox.types.ts";
import type { TicketResult } from "../run-eval/score-table.types.ts";
import type { EvalEntry } from "../run-eval/set.types.ts";
import type { Stopped } from "../run-eval/store.types.ts";
import type { HostBrief, Place } from "../run-eval/worker.types.ts";
import type { SchemaEntry } from "../ticket-mode/config-schema/config-schema.types.ts";
import type { ParentTicket } from "../ticket-mode/worker-files/worker-files.ts";

/** What the eval reads and runs. Every one is read-only toward the tracker and the code host. */
export type RunEvalDependencies = Readonly<{
  /** The ticket, and its attachments downloaded into `directory`; and its parent with the parent's attachments (under `directory/parent`), or null when it has none. */
  readTicket: (key: string, directory: string) => Promise<{ ticket: Ticket; attachments: readonly string[]; parent: ParentTicket | null }>;
  /** The merged pull request's diff, its base to its head. */
  readMergedDiff: (repository: string, number: number) => string;
  /** Where the history of `repo` up to `sha` is fetched from: the host's checkout when it holds `sha`, else the repository's URL. */
  sourceOf: (repository: string, sha: string) => string;
  git: Git;
  /** Run the headless worker, `claude` with `args` in `cwd`, and return what it printed. */
  work: (options: { cwd: string; args: readonly string[]; env: Record<string, string> }) => Promise<string>;
  /** Run a shell command in `cwd`; true when it exits 0. */
  test: (options: { cwd: string; command: string; env: Record<string, string> }) => Promise<boolean>;
  /** Ask the reviewer, working in `cwd`, and return its last message (`review-eval.ts`'s `review`). */
  review: (options: { cwd: string; prompt: string; model: string; effort: string }) => Promise<string>;
  /** The program the pre-PR review's stand-in runs (`scripts/evals/eval-review-local.ts` under this node), the ticket's folder and record named after it, then the worker's own arguments. */
  reviewer: readonly string[];
  host: HostBrief;
  env: Readonly<Record<string, string | undefined>>;
  now: () => number;
}>;

/** The model and effort the worker runs with, and the directory each ticket's throwaway folder is made under. */
export type RunOptions = Readonly<{ model: string; effort: string; workDir: string }>;

/** A ticket's throwaway folder: the worker's places, and the eval's own bare origin, record of stand-in calls, empty `gh` configuration and the host file that does not exist. */
export type EvalPlace = Place & Readonly<{ dir: string; origin: string; record: string; ghConfig: string; noHost: string }>;

/** The output streams a command writes to. */
export type Io = Readonly<{ out?: (text: string) => void; err?: (text: string) => void }>;

/** What `main` is handed: the board's saved model and effort, the directories, the store, the key's schema, and the output streams. */
export type MainSetup = {
  defaults: { model: string; effort: string }; workDir?: string; setsDir?: string; store: StoreOptions; schema: readonly SchemaEntry[];
} & Io;

/** The board's saved model and effort a run falls back to when `--model` or `--effort` names none. */
export type Defaults = Readonly<{ model: string; effort: string }>;

/** What one run of the tickets works with: the tickets in order, what the eval reads and runs, the run's options, and the token cap. */
export type SetWork = { chosen: readonly EvalEntry[]; deps: RunEvalDependencies; run: RunOptions; tokenCap: number };

/** The results of one run of the tickets, and why it stopped early when the token cap was reached. */
export type SetResult = { results: TicketResult[]; stopped: Stopped | null };

/** A ticket's folder that could not be made, with the reason. */
export type PlaceFailure = { failure: string };

/** One step of a ticket, which may throw and is then a note rather than a value. */
export type Step<T> = () => T | Promise<T>;

/** What one ticket's worker is run with: the ticket, what the eval reads and runs, the run's options and the ticket's folder. */
export type WorkerRun = { entry: EvalEntry; deps: RunEvalDependencies; options: RunOptions; place: EvalPlace };

/** What a worker's run came to: its tokens and wall time, and a note when it failed. */
export type Worked = { tokens: number | null; wallMs: number; note?: string };

/** What scoring the worker's tree takes: the ticket's run, its notes so far, the merged pull request's diff, and the worker's run. */
export type CheckIn = { work: WorkerRun; notes: string[]; merged: string; run: Worked };

/** What the reviewer is asked about: what the eval runs, the ticket's folder, the worker's tree and its diff. */
export type ReviewIn = { deps: RunEvalDependencies; place: EvalPlace; tree: string; diff: string };

/** The reviewer's verdict on the worker's diff, or the note saying why there is none. */
export type ReviewOutcome = { verdict: Label | null; note?: string };

/** What the reviewer's prompt names: the ticket's file, the diff's file, and the pull request's body file or null. */
export type PromptFields = { ticket: string; diff: string; pullRequest: string | null };

/** What a worker that failed printed and wrote to its error stream, as the failure carries them. */
export type ErroredRun = { stdout?: unknown; stderr?: unknown };

/** The output streams and the results directory a `compare` reads. */
export type CompareSetup = { resultsDir: string } & Io;

/** Where a `bar` reads the two runs and the outcome log, and where it writes. */
export type BarSetup = { resultsDir: string; outcomesFile: string } & Io;

/** What a `bar` judges: the text it prints, and whether the bar is met. */
export type BarJudgement = { text: string; met: boolean };

/** Where a `bar`'s verdict is printed and refused, once the arguments are read. */
export type BarPlace = { resultsDir: string; outcomesFile: string; out: (text: string) => void; err: (text: string) => void };

/** Where a `compare`'s verdict is printed and refused, once the arguments are read. */
export type ComparePlace = { resultsDir: string; out: (text: string) => void; err: (text: string) => void };

/** Writes one line of text to an output stream. */
export type OutputWriter = (text: string) => void;

/** The stand-ins a world is built with, beside the defaults: any of the eval's dependencies, and the worker's folder writer. */
export type WorldOverrides = Partial<RunEvalDependencies> & { worker?: (folder: string) => void };

/** What the stand-ins were asked, in order: the worker's runs, the tests and the reviews. */
export type WorldCalls = {
  work: { cwd: string; args: readonly string[]; env: Record<string, string> }[];
  tests: { cwd: string; command: string; env: Record<string, string> }[];
  reviews: { cwd: string; prompt: string; model: string; effort: string }[];
};

/** The stand-ins of the end-to-end world beside the defaults: any of the eval's dependencies, and the worker's printed result. */
export type EndToEndOverrides = Partial<RunEvalDependencies> & { worker?: string };
