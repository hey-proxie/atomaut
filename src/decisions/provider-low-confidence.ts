/**
 * Host modules are imported when a command needs them, not at the top, because those modules resolve the host's checkout on import.
 */
import { readFileSync, realpathSync } from "node:fs";
import { rows } from "../plugins/rows.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import type { LabelledRowRead } from "../plugins/contracts/code-host-rows-classes.types.ts";
import { pathToFileURL } from "node:url";
import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import { confidenceReading, DEFAULT_WINDOW_MS, formatConfidenceReading, parseWindow, type ConfidenceReading, type ConfidenceRow } from "./provider-confidence.ts";

/** The least decisions a question must have been asked in the window before its share means anything. */
export const MIN_DECISIONS = 20;
/** The share of those held back by the floor that a question must EXCEED. */
export const MIN_UNDER_FLOOR_SHARE = 0.3;
/**
 * The ledger class every improvement row carries as `class:provider-low-confidence`. The project's `.agent-org/failure-classes.json` needs an entry for it before a row carrying it closes, or the class-repeat reading names it an unknown class.
 */
export const CLASS_ID = "provider-low-confidence";
const CLASS_LABEL = `class:${CLASS_ID}`;
/** A bare `#N` names a row of the home tracker, which the label and the row are filed into; the declaration is not read here, since `--question` answers on a host with no project. */
const CLASS_LABEL_DESCRIPTION = "A question the decision provider is often unsure of: its improvement row (#4750)";
/** The session a row is filed as when the caller names none: the gate that will run this. */
const FILER_SESSION = "work-gate";
/** `gh issue list` is asked for this many rows; a listing that fills it may be cut short, so it is refused rather than read as complete. */
const LIST_LIMIT = 200;
const PERCENT = 100;
const EMPTY = "-";
const MS_PER_HOUR = 3_600_000;
const NO_PROVIDER = "No decision provider is declared, or no use is switched on: nothing is asked and nothing is filed.";
const REPO_KEY = "agent-org";

export type LowConfidenceOptions = { minDecisions?: number; share?: number };

/**
 * `<use>/<question>`: the one name a question has across the reading, the row's title and the check command.
 *
 * @param row the question's row, whose use and question make its key
 */
export const questionKey = (row: Pick<ConfidenceRow, "use" | "question">): string => `${row.use}/${row.question}`;

export type QuestionVerdict = "settled" | "still-low" | "too-few" | "not-asked";

/** The module that asks each use's questions, so the row's Region names the file whose criteria the work changes. A use not listed gets the shared adapter alone. */
const MODULE_OF_USE: Readonly<Record<string, string>> = {
  "model-routing": "routes/engineer-route", "wake-triage": "routes/triage-provider", "ci-failure-class": "ci/ci-failure-class",
  "failure-class-match": "failures/class-match", "duplicate-row": "duplicate-row", "review-depth": "review/review-depth",
};
const ADAPTER = "decisions/decision-provider";

export const improvementTitle = (row: Pick<ConfidenceRow, "use" | "question">): string => `Raise the provider's confidence on ${questionKey(row)}`;

const percent = (share: number): string => `${Math.round(share * PERCENT)}%`;
const number = (value: number | undefined): string => (value === undefined ? EMPTY : value.toFixed(2));
const day = (at: number): string => new Date(at).toISOString();

/** The code host's program as `class-repeat.ts` runs it: arguments in, stdout out, a throw on a refusal. The code host's operations below are run on it. */
export type Gh = RowsRun;

export type FilingIo = {
  /** The uses the provider may be asked about: empty with no `jev` provider declared, and otherwise those switched on. Anything else is not read and not filed. */
  uses: ReadonlySet<string>;
  run: Gh;
  repo: string;
  fileRow: (argv: string[]) => string;
  session?: string;
  options?: LowConfidenceOptions;
};

export type Outcome = { filed: string } | { skipped: string } | { refused: string };

type Tracked = LabelledRowRead;

const messageOf = (err: unknown): string => String((err as { message?: unknown })?.message ?? err).split("\n")[0].slice(0, 200);

const EXIT = { OK: 0, STILL_LOW: 1, CANNOT_ASK: 2 };

const flagText = (argv: readonly string[], name: string): string | undefined => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? flagValue(argv, name) : argv[at + 1];
};

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  refuseUnknownFlags(["--since", "--since=", "--log=", "--question=", "--file", "--session=", "--repo="], { entry: import.meta.url, command: "node src/decisions/provider-low-confidence.ts" });
  const reading = await liveReading(process.argv);
  const key = flagValue(argv, "question");
  if (key !== undefined) printCheck(reading, key);
  const uses = await liveUses();
  if (uses.size === 0) exitNoProvider();
  await runModeOf(argv, reading, { uses, ...(await liveTracker(argv)) });
  process.exit(EXIT.OK);
}

function exitNoProvider(): never {
  process.stdout.write(`${NO_PROVIDER}\n`);
  return process.exit(EXIT.OK);
}

async function runModeOf(argv: readonly string[], reading: ConfidenceReading, io: Pick<FilingIo, "uses" | "run" | "repo">): Promise<void> {
  if (argv.includes("--file")) await fileMode(argv, reading, io);
  else process.stdout.write(`${describePlan(reading, candidates(reading, io))}\n`);
}

/**
 * THE QUESTIONS THIS RUN WOULD FILE AND THE ONES IT WOULD HOLD BACK, by key. Reads the tracker once, and only when a question is a candidate. A tracker that cannot be read files nothing, since not seeing an open row is not seeing none.
 *
 * @param reading the decision log's reading for the window
 * @param io the uses switched on, the code host's program, the tracker's repository and the thresholds
 */
export function candidates(reading: ConfidenceReading, io: Pick<FilingIo, "uses" | "run" | "repo" | "options">): { file: ConfidenceRow[]; skipped: Record<string, Outcome> } {
  const asked = lowConfidenceQuestions(reading, io.options).filter((row) => io.uses.has(row.use));
  if (asked.length === 0) return { file: [], skipped: {} };
  const tracked = listTracked(io.run, io.repo);
  if ("unreadable" in tracked) return refusedAll(asked, tracked.unreadable);
  return planFiling(asked, tracked, reading.since);
}

function refusedAll(asked: readonly ConfidenceRow[], unreadable: string): { file: ConfidenceRow[]; skipped: Record<string, Outcome> } {
  return { file: [], skipped: Object.fromEntries(asked.map((row) => [questionKey(row), { refused: `the tracker could not be read, so no open row could be ruled out: ${unreadable}` }])) };
}

function planFiling(asked: readonly ConfidenceRow[], tracked: readonly Tracked[], since: number): { file: ConfidenceRow[]; skipped: Record<string, Outcome> } {
  const skipped: Record<string, Outcome> = {};
  const file: ConfidenceRow[] = [];
  for (const row of asked) {
    const why = heldBack(row, tracked, since);
    if (why === undefined) file.push(row);
    else skipped[questionKey(row)] = { skipped: why };
  }
  return { file, skipped };
}

/**
 * Why a question is not filed this run, or `undefined` when it should be: an open row of its title, or one that closed after the window began.
 *
 * The tracker is read on every run, so it is the memory of what is already being worked. A row that closed inside the window also holds the question back, because the window still contains the decisions that made it low; refiling then would open a twin the minute the fix merged.
 *
 * @param row the question's row in the reading
 * @param tracked the class's rows, open and closed
 * @param since the start of the window, in milliseconds
 */
function heldBack(row: ConfidenceRow, tracked: readonly Tracked[], since: number): string | undefined {
  const title = improvementTitle(row);
  const open = tracked.find((entry) => entry.title === title && entry.state.toUpperCase() === "OPEN");
  if (open !== undefined) return `#${open.number} is open for it`;
  const recent = tracked.find((entry) => entry.title === title && entry.closedAt !== null && Date.parse(entry.closedAt) > since);
  return recent === undefined ? undefined : `#${recent.number} closed inside the window, which still holds the decisions that made it low`;
}

/**
 * The rows of the class, open and closed. A listing of `LIST_LIMIT` or more is refused, never read as the whole: it is the population the filing's duplicate check may not guess at. The rows are read as a connection, not a search: the old `--label` listing was a GitHub search, and the code host's read throws for a read that is not a list.
 *
 * @param run the code host's program
 * @param repo the repository the tracker is in
 */
function listTracked(run: Gh, repo: string): Tracked[] | { unreadable: string } {
  try {
    return checkedListing(rows().labelledRowsOf({ repo, label: CLASS_LABEL, run }));
  } catch (err) {
    return { unreadable: messageOf(err) };
  }
}

function checkedListing(listed: Tracked[]): Tracked[] | { unreadable: string } {
  if (listed.length >= LIST_LIMIT) return { unreadable: `the listing filled its ${LIST_LIMIT}-row limit and may be cut short` };
  return listed;
}

/**
 * THE QUESTIONS WORTH A ROW: asked at least `minDecisions` times and held back by the floor on MORE than `share` of them. Pure, over the reading `confidenceReading` returns. An answer that fell back
 * for any other reason (a refusal, a 422) is not under the floor, so it is not counted here (`provider-confidence.ts` counts it apart).
 *
 * @param reading the reading `confidenceReading` returns
 * @param options the thresholds, defaulting to `MIN_DECISIONS` and `MIN_UNDER_FLOOR_SHARE`
 * @param options.minDecisions the fewest decisions a question must have been asked
 * @param options.share the share held back by the floor that a question must exceed
 */
export function lowConfidenceQuestions(reading: ConfidenceReading, { minDecisions = MIN_DECISIONS, share = MIN_UNDER_FLOOR_SHARE }: LowConfidenceOptions = {}): ConfidenceRow[] {
  return reading.rows.filter((row) => row.asked >= minDecisions && row.underFloorShare > share);
}

async function fileMode(argv: readonly string[], reading: ConfidenceReading, io: Pick<FilingIo, "uses" | "run" | "repo">): Promise<void> {
  const session = flagValue(argv, "session");
  if (session === undefined) cannotAsk("--file takes --session=<you>: a row filed as nobody has no owner to ask.");
  const { runRowFile } = await import("../failures/class-repeat.ts");
  process.stdout.write(`${JSON.stringify(fileLowConfidence(reading, { ...io, fileRow: runRowFile, session }), null, 2)}\n`);
}

/**
 * FILE ONE IMPROVEMENT ROW PER LOW-CONFIDENCE QUESTION, by key, never a second while one is open. Returns `{}` and asks `gh` nothing when no use is on or no question qualifies, so a host
 * without the provider is exactly as it was. NEVER THROWS: a refusal is the question's `refused`, and the next run tries again. It does not reuse `fileClassRepeats`: that files once per class and only at a second closed occurrence, and this needs one row per question.
 *
 * @param reading the decision log's reading for the window
 * @param io the uses, the code host's program, the repository, the row filer and the session
 */
export function fileLowConfidence(reading: ConfidenceReading, io: FilingIo): Record<string, Outcome> {
  const { file, skipped } = candidates(reading, io);
  const outcomes = { ...skipped };
  for (const row of file) outcomes[questionKey(row)] = fileOne(row, reading, io);
  return outcomes;
}

function fileOne(row: ConfidenceRow, reading: ConfidenceReading, io: FilingIo): Outcome {
  try {
    rows().ensureTriageLabel({ repo: io.repo, label: CLASS_LABEL, description: CLASS_LABEL_DESCRIPTION, run: io.run });
    return { filed: rowNumberOf(io.fileRow(improvementArgv(row, reading, io.session))) };
  } catch (err) {
    return { refused: refusalOf(err) };
  }
}

/**
 * The argv `row-file` is given: the home tracker (`--tracker=` is its empty key, as for the class row), the class label and the session. Not a defect, so no `--kind`.
 *
 * @param row the question's row in the reading
 * @param reading the decision log's reading for the window
 * @param session the seat the row is filed as
 */
export function improvementArgv(row: ConfidenceRow, reading: ConfidenceReading, session: string = FILER_SESSION): string[] {
  return ["--tracker=", "--label", CLASS_LABEL, `--session=${session}`, "--title", improvementTitle(row), "--body", improvementBody(row, reading)];
}

/**
 * The body of one improvement row: what was read, where the work is, the method, and the commands that say it is done. It states the figures it was filed on and no more.
 *
 * @param row the question's row in the reading
 * @param reading the decision log's reading for the window
 */
export function improvementBody(row: ConfidenceRow, reading: ConfidenceReading): string {
  return [...figuresLines(row, reading), ...barAndScopeLines(), ...regionAndChangeLines(row), ...acceptanceLines(row), ...doneLines(row), ...openCheckLines(row, reading)].join("\n");
}

function figuresLines(row: ConfidenceRow, reading: ConfidenceReading): string[] {
  const key = questionKey(row);
  const floor = row.floor === undefined ? "a floor the log did not name" : `the floor ${row.floor.value}`;
  return [
    "## What it is", "",
    `**The provider was held back by its floor on ${row.underFloor} of ${row.asked} decisions (${percent(row.underFloorShare)}) for \`${key}\`**, between ${day(reading.since)} and ${day(reading.until)}: `
      + `a mean confidence of ${number(row.meanConfidence)} and a median of ${number(row.medianConfidence)} against ${floor}. Each held-back answer took the deterministic rule instead, `
      + "so the provider is asked on this question and not used.", "",
  ];
}

function barAndScopeLines(): string[] {
  return [
    `The bar is MORE than ${percent(MIN_UNDER_FLOOR_SHARE)} of at least ${MIN_DECISIONS} decisions, and a refusal, a 422 or a timeout is not counted (#4750, use 2 of #4627). `
      + "Filed by the filer that read the decision log; nobody had to notice.", "",
    "The provider stays OPTIONAL (chairman, #4627): this row changes the question's wording and state, never whether a provider is needed.", "",
    "The repository is `a11ign/agent-org`; paths are relative to its root.", "",
  ];
}

function regionAndChangeLines(row: ConfidenceRow): string[] {
  return [
    "## Region", "", "```", ...regionFiles(row.use).map((file) => `${REPO_KEY}:${file}`), "```", "",
    "## Change", "",
    "The improvement method is TypeSafe's own guidance (its `confidence` page and the consistency cookbooks for Noul and Choice), as #4751 applied it to the routing questions:", "",
    "1. **Structured `criteria`:** each option carries `what`, `not_for` and `examples`, in place of a one-line description.",
    "2. **A score's `levels`** each carry a `summary` and `signals` (the observable features of a row at that level).",
    "3. **Examples from OUR closed rows,** whose correct answer is now known from the outcome, each cited by row number; at least two per option, none invented.",
    "4. **Trimmed, structured `state`:** only the fields the criteria name, under `MAX_STATE_BYTES`, never an agent-written body.",
    "5. **Tests:** every option has `what`, `not_for` and two examples naming a real row, with a control that fails on an example naming a row that is not in the closed-row list.", "",
  ];
}

function acceptanceLines(row: ConfidenceRow): string[] {
  const unit = regionFiles(row.use).filter((file) => file.endsWith(".test.ts"));
  return [
    "## Acceptance", "", "```bash",
    `cd ~/repos/atomaut && pnpm exec rstest run --config scripts/rstest/rstest.config.* ${unit.join(" ")}`, "```", "",
  ];
}

function doneLines(row: ConfidenceRow): string[] {
  const key = questionKey(row);
  return [
    "## Done-when", "",
    "1. The Acceptance passes and the pull request is merged.",
    `2. After a release carrying the merge and at least ${MIN_DECISIONS} decisions of \`${row.use}\` made on it, \`node src/decisions/provider-low-confidence.ts --question=${key}\` run with \`--since\` `
      + "set to a window that starts AFTER that release exits 0, and its output is quoted on the row beside the reading above. Exit 1 is still low, and exit 2 is too few decisions to say: neither closes the row.", "",
  ];
}

function openCheckLines(row: ConfidenceRow, reading: ConfidenceReading): string[] {
  const span = windowText(reading);
  return [
    "## Open-check", "", "```", transcript(row, reading, span), "```", "",
    "## Fleet", "", "No (source and tests only).", "",
  ];
}

/**
 * The Region of a use's improvement row, as `row-file` reads it: keyed, because the paths are in `a11ign/agent-org` and a bare path is the project's own tree.
 *
 * @param use the provider use the question belongs to
 */
export function regionFiles(use: string): string[] {
  const own = MODULE_OF_USE[use];
  const names = own === undefined ? [ADAPTER] : [own, ADAPTER];
  return names.flatMap((name) => [`src/${name}.ts`, `src/${name}.test.ts`]);
}

/**
 * The reading for ONE question as `provider-confidence.ts` prints it, under its command: what the Open-check shows is pasted from that formatter, not retyped.
 *
 * @param row the question's row in the reading
 * @param reading the decision log's reading for the window
 * @param windowText the window as the command takes it
 */
function transcript(row: ConfidenceRow, reading: ConfidenceReading, windowText: string): string {
  const single: ConfidenceReading = { ...reading, decisions: row.asked, rows: [row] };
  return [`$ node src/decisions/provider-confidence.ts --since ${windowText}`, formatConfidenceReading(single)].join("\n");
}

/**
 * The window as `parseWindow` takes it back (`24h`, `7d`), so the command in the row asks for the span that was read.
 *
 * @param reading the decision log's reading for the window
 */
export function windowText(reading: ConfidenceReading): string {
  const hours = (reading.until - reading.since) / MS_PER_HOUR;
  return Number.isInteger(hours / 24) && hours >= 24 ? `${hours / 24}d` : `${Math.max(1, Math.ceil(hours))}h`;
}

function rowNumberOf(output: string): string {
  const last = output.trim().split("\n").pop() ?? "";
  const match = /\/issues\/(\d+)\s*$/.exec(last);
  return match?.[1] === undefined ? last.slice(0, 200) || "(row-file printed nothing)" : `#${match[1]}`;
}

/**
 * The first line of `row-file`'s stderr that is not empty, which is its refusal; the error's own first line when it wrote none.
 *
 * @param err the error the `row-file` call threw
 */
function refusalOf(err: unknown): string {
  const line = String((err as { stderr?: unknown })?.stderr ?? "").split("\n").find((text) => text.trim() !== "");
  return (line ?? messageOf(err)).trim().slice(0, 200);
}

function cannotAsk(message: string): never {
  process.stderr.write(`CANNOT ASK: ${message}\n`);
  process.exit(EXIT.CANNOT_ASK);
}

/**
 * The code host's program and the home tracker's repository, resolved only when a question may be filed: a host with no provider never needs either. What the program prints on stderr stays in a failure's message.
 *
 * @param argv the command's arguments
 */
async function liveTracker(argv: readonly string[]): Promise<{ run: Gh; repo: string }> {
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const run: Gh = (args) => rows().runnerWith({ echo: false })(args);
  return { run, repo: flagValue(argv, "repo") ?? homeProjectDeclaration().repo };
}

/**
 * What a run would file, one line a question, with the title; `--file` is what files it.
 *
 * @param reading the decision log's reading for the window
 * @param plan the questions to file and the ones held back
 */
function describePlan(reading: ConfidenceReading, plan: ReturnType<typeof candidates>): string {
  if (plan.file.length === 0 && Object.keys(plan.skipped).length === 0) return `No question is under the floor on more than ${percent(MIN_UNDER_FLOOR_SHARE)} of at least ${MIN_DECISIONS} decisions: nothing to file.`;
  const lines = [
    ...plan.file.map((row) => `WOULD FILE: ${improvementTitle(row)} (${row.underFloor} of ${row.asked}, ${percent(row.underFloorShare)}; mean ${number(row.meanConfidence)}, median ${number(row.medianConfidence)})`),
    ...Object.entries(plan.skipped).map(([key, outcome]) => `NOT FILED: ${key}: ${"skipped" in outcome ? outcome.skipped : "refused" in outcome ? outcome.refused : ""}`),
  ];
  return [`Provider low confidence, ${day(reading.since)} to ${day(reading.until)}`, "", ...lines].join("\n");
}

function printCheck(reading: ConfidenceReading, key: string): never {
  const { verdict, row } = questionVerdict(reading, key);
  const figures = row === undefined ? "it was not asked in the window" : `${row.underFloor} of ${row.asked} under the floor (${percent(row.underFloorShare)})`;
  process.stdout.write(`${key}: ${verdict}: ${figures}. The bar is more than ${percent(MIN_UNDER_FLOOR_SHARE)} of at least ${MIN_DECISIONS}.\n`);
  return process.exit(verdict === "settled" ? EXIT.OK : verdict === "still-low" ? EXIT.STILL_LOW : EXIT.CANNOT_ASK);
}

/**
 * Whether one question has come up: `settled` needs at least `minDecisions` AND a share at or under `share`. Too few decisions is a different answer from a good one, and never `settled`.
 *
 * @param reading the decision log's reading for the window
 * @param key the question's key, `<use>/<question>`
 * @param options the thresholds, defaulting to the constants
 */
export function questionVerdict(reading: ConfidenceReading, key: string, options: LowConfidenceOptions = {}): { verdict: QuestionVerdict; row?: ConfidenceRow } {
  const { minDecisions = MIN_DECISIONS, share = MIN_UNDER_FLOOR_SHARE } = options;
  const row = reading.rows.find((candidate) => questionKey(candidate) === key);
  if (row === undefined) return { verdict: "not-asked" };
  if (row.asked < minDecisions) return { verdict: "too-few", row };
  return { verdict: row.underFloorShare > share ? "still-low" : "settled", row };
}

async function liveReading(argv: readonly string[]): Promise<ConfidenceReading> {
  const since = flagText(argv, "since");
  const windowMs = since === undefined ? DEFAULT_WINDOW_MS : parseWindow(since);
  if (windowMs === undefined) cannotAsk(`--since takes a number and m, h or d (30m, 24h, 7d), not ${JSON.stringify(since)}.`);
  return confidenceReading(readLog(await logPathOf(argv)), { now: Date.now(), windowMs });
}

async function logPathOf(argv: readonly string[]): Promise<string> {
  const logPath = flagValue(argv, "log");
  if (logPath !== undefined) return logPath;
  const { stateEntryPath } = await import("../host/host-config.ts");
  const { decisionLogPathFrom } = await import("./decision-provider.ts");
  return decisionLogPathFrom(stateEntryPath("wake-ledger"));
}

/**
 * An absent log is the provider never having been asked; any other failure to read it is not that.
 *
 * @param path the decision log's path
 */
function readLog(path: string): string[] {
  try {
    return readFileSync(path, "utf8").split("\n");
  } catch (err) {
    if ((err as { code?: string })?.code === "ENOENT") return [];
    return cannotAsk(`the decision log could not be read (${(err as { code?: string })?.code ?? "unknown error"}). That is a failed read, NOT a provider asked nothing.`);
  }
}

/**
 * The uses the host's provider may answer: none when no `jev` provider is declared (or the declaration cannot be read), else those switched on in the project's switches file. Only the declared provider's name is read here, the same way `provider-confidence.ts` reads it.
 *
 * A declaration that cannot be read is a host with no provider to improve: this use is optional, and the tick's other reads say what is wrong with the host.
 */
async function liveUses(): Promise<Set<string>> {
  try {
    return await switchedUses();
  } catch {
    return new Set();
  }
}

async function switchedUses(): Promise<Set<string>> {
  const { homeHostConfig } = await import("../host/host-config.ts");
  if (homeHostConfig().triage?.provider !== "jev") return new Set();
  const { decisionSwitchesPath, readSwitches } = await import("./decision-provider.ts");
  const { processState } = await import("../routes/triage-provider.ts");
  const { HOME_SETTINGS } = await import("../project/project-config.ts");
  const switches = readSwitches(decisionSwitchesPath(HOME_SETTINGS), { diagnostic: () => {}, state: processState, read: readFileSync });
  return new Set(Object.entries(switches).filter(([, on]) => on === true).map(([use]) => use));
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main();
