/** Do not import `engineer-route.ts` at the top of this file: it resolves the host's checkout when imported, so this reading and its test would refuse on a machine with no `ATOMAUT_HOST`, for a question that is only about the lines it is handed. */
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import type { ErrorWithCode } from "./index.types.ts";
import type {
  AccuracyOptions, AccuracyReading, AnswerScore, Bucket, BucketOptions, Criteria, CriteriaData, CriteriaExample, DecisionsAndRepos, ExampleSize, Given, JoinedRows, JoinInput,
  LatestDecisions, LogLineReading, MergedDiff, MergeEntryPr, MergesOptions, NearestLevel, NumstatEntry, Outcome, OutcomeInput, ParsedDecision, QuestionReading, QuestionReadingInput,
  ReadQuestionInput, RoutingDecision, Run, Scored, SummaryInput, Tally, NamedRow, DecisionsRead, AnsweredLine, MergeTotals,
} from "./route-accuracy.types.ts";

/** The confidence buckets' inner edges: under 0.4, 0.4 to 0.55, 0.55 to 0.7, 0.7 and over. The last is the floor the host runs at (`minConfidence`), so "under 0.7 against 0.7 and over" is the floor's own question. */
export const FLOOR = 0.7;
export const BUCKET_EDGES = Object.freeze([0.4, 0.55, FLOOR]);
/** The fewest decisions a bucket needs before its agreement is printed as a rate. One row moves a rate of four by 25 points, so a smaller sample is printed as a count. */
export const MIN_SAMPLE = 10;
/** The largest diff a `mechanical: yes` is true of: files, and lines added plus removed (the criteria's own measure, less `.acceptance/` and `.changeset/`). */
export const MECHANICAL_MAX_FILES = 8;
export const MECHANICAL_MAX_LINES = 50;
/** The questions with no ground truth in a diff, printed as NOT MEASURED and never invented. */
export const NOT_MEASURED = Object.freeze({
  subsystems: "whether modules interact is a fact about the code before the change, which a diff does not carry",
  debugging: "whether the cause was stated is a fact about the row's text, which a diff does not carry",
});
/** A tracker named in a branch's tail: `…-agent-org-688` is that tracker's row 688, not a11ign's. */
const OTHER_TRACKERS = Object.freeze(["agent-org"]);
const LOG_SCALE_OFFSET = 1;
const PERCENT = 100;
const NAMED_ROWS = 40;

const SCORED: readonly Scored[] = Object.freeze(["score", "mechanical"] as const);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const ROW_ID = /^row-(\d+)$/;

const SIZE_TEXT = /^(\d+) files?, \+(\d+) -(\d+)$/;
const ROW_NAME = /^a11ign#(\d+)$/;

/**
 * The limits are set just over the largest "a few stated edits" example (8 files, 47 lines). A diff that small can still have been designed, so agreement on this question is a size reading, not a proof.
 * @param diff the files and lines the merged diff changed
 */
export const isMechanicalDiff = (diff: Pick<MergedDiff, "files" | "lines">): boolean => diff.files <= MECHANICAL_MAX_FILES && diff.lines <= MECHANICAL_MAX_LINES;

const edgeLabel = (edge: number): string => String(edge);
/** The bucket labels, lowest confidence first. */
export const BUCKET_LABELS: readonly string[] = Object.freeze([
  `under ${edgeLabel(BUCKET_EDGES[0])}`,
  ...BUCKET_EDGES.slice(1).map((edge, i) => `${edgeLabel(BUCKET_EDGES[i])} to ${edgeLabel(edge)}`),
  `${edgeLabel(FLOOR)} and over`,
]);
const bucketOf = (confidence: number): number => BUCKET_EDGES.filter((edge) => confidence >= edge).length;

const bucketFrom = (label: string, { n: sampleCount, agreed, near }: Tally, { withNear }: BucketOptions): Bucket => ({
  label, n: sampleCount, agreed, near: withNear ? near : undefined,
  rate: sampleCount >= MIN_SAMPLE ? agreed / sampleCount : undefined,
  nearRate: withNear && sampleCount >= MIN_SAMPLE ? near / sampleCount : undefined,
});

const pct = (share: number): string => `${Math.round(share * PERCENT)}%`;
const rowsText = (list: readonly NamedRow[]): string => {
  const shown = list.slice(0, NAMED_ROWS).map(({ row, asks }) => `row-${row}${asks > 1 ? ` (asked ${asks} times)` : ""}`).join(", ");
  return list.length > NAMED_ROWS ? `${shown}, and ${list.length - NAMED_ROWS} more` : shown;
};
const cell = (bucket: Bucket, at: "rate" | "nearRate"): string => bucket.n === 0 ? "-" : (bucket[at] === undefined ? `n=${bucket.n}, not a rate` : `${pct(bucket[at] as number)} of ${bucket.n}`);

const MERGE_SUBJECT = /^Merge pull request #\d+ from \S+\/(\S+)$/;
const NOT_COUNTED = [".acceptance/", ".changeset/"];

const gitIn: Run = (repository, commandArguments) => execFileSync("git", ["-C", repository, ...commandArguments], { encoding: "utf8", env: sandboxGitEnvironment(), maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

const EXIT = { REPORTED: 0, CANNOT_READ: 2 };

async function main(): Promise<void> {
  refuseUnknownFlags(["--log=", "--repos=", "--ref="], { entry: import.meta.url, command: "node src/routes/route-accuracy.ts" });
  const logPath = flagValue(process.argv, "log") ?? await decisionLogPathOrExit();
  const repos = (flagValue(process.argv, "repos") ?? "").split(",").filter((repository) => repository !== "");
  const { decisions, unreadable } = routingDecisionsIn(readLog(logPath));
  requireReposFor({ decisions, repos });
  if (decisions.length === 0) reportNoDecisions(unreadable);
  const criteria = await criteriaFromEngineerRoute();
  const merges = mergesOrExit({ decisions, repos });
  process.stdout.write(`${formatRouteAccuracy(routeAccuracy(decisions, merges, { criteria, unreadable }))}\n`);
  process.exit(EXIT.REPORTED);
}

async function decisionLogPathOrExit(): Promise<string> {
  try {
    return await decisionLogPathOfHost();
  } catch (error) {
    return cannotRead(`the decision log's place could not be worked out (${(error as Error)?.name ?? "unknown error"}); pass --log=<path>.`);
  }
}

async function decisionLogPathOfHost(): Promise<string> {
  const { stateEntryPath } = await import("../host/host-config.ts");
  const { decisionLogPathFrom } = await import("../decisions/decision-provider.ts");
  return decisionLogPathFrom(stateEntryPath("wake-ledger"));
}

function requireReposFor({ decisions, repos }: DecisionsAndRepos): void {
  if (decisions.length > 0 && repos.length === 0) cannotRead("--repos=<path>,<path> names the checkouts whose merged pull requests the rows are joined to; without it every row would read as unmerged.");
}

function reportNoDecisions(unreadable: number): void {
  const nothing: Criteria = { scoreExamples: [], exampleRows: new Set() };
  const empty = routeAccuracy([], new Map(), { criteria: nothing, unreadable });
  process.stdout.write(`${formatRouteAccuracy(empty)}\n`);
  process.exit(EXIT.REPORTED);
}

async function criteriaFromEngineerRoute(): Promise<Criteria> {
  const route = await import("./engineer-route.ts");
  return criteriaOf({ score: route.SCORE_LEVEL_DATA, others: [route.MECHANICAL_DATA.yes, route.MECHANICAL_DATA.no, route.SUBSYSTEMS_DATA.yes, route.SUBSYSTEMS_DATA.no, route.DEBUGGING_DATA.yes, route.DEBUGGING_DATA.no] });
}

function mergesOrExit({ decisions, repos }: DecisionsAndRepos): Map<number, MergedDiff> {
  try {
    return mergesOf(new Set(decisions.map(({ row }) => row)), repos, { ref: flagValue(process.argv, "ref") });
  } catch (error) {
    return cannotRead(`git could not read a repository's merges (${(error as Error)?.message?.split("\n", 1)[0] ?? "unknown error"}).`);
  }
}

function cannotRead(message: string): never {
  process.stderr.write(`CANNOT READ: ${message}\n`);
  process.exit(EXIT.CANNOT_READ);
}

/**
 * An absent log is the provider never having been asked, so the reading is empty; any other failure to read it is not that.
 * @param path the decision log's file
 */
function readLog(path: string): string[] {
  try {
    return readFileSync(path, "utf8").split("\n");
  } catch (error) {
    if ((error as ErrorWithCode)?.code === "ENOENT") return [];
    return cannotRead(`the decision log could not be read (${(error as ErrorWithCode)?.code ?? "unknown error"}). That is a failed read, NOT a provider asked nothing.`);
  }
}

/**
 * THE MERGED DIFF OF EACH WANTED ROW across `repos`: every first-parent merge of `ref` whose branch ends in the row's number. A row merged more than once (a follow-up, a fix) is the union of its files and
 * the sum of its lines, with the merge count kept so it is printed. A path is namespaced by repository, so two repositories' `src/index.ts` are two files.
 * @param rows the row numbers whose merges are wanted
 * @param repos the checkouts to read merges from
 * @param options the reading's options
 * @param options.ref the ref whose first-parent merges are read, `origin/main` by default
 * @param options.run the git runner, which reads a checkout's output
 */
export function mergesOf(rows: ReadonlySet<number>, repos: readonly string[], { ref = "origin/main", run = gitIn }: MergesOptions = {}): Map<number, MergedDiff> {
  const files = new Map<number, Set<string>>();
  const lines = new Map<number, number>();
  const merges = new Map<number, number>();
  for (const repository of repos) {
    const entries = run(repository, ["log", "--first-parent", "--merges", "--format=%H%x09%s", ref]).split("\n");
    for (const entry of entries) {
      mergeEntry({ repository, entry, rows, files, lines, merges, run });
    }
  }
  return totalsOf({ files, lines, merges });
}

/**
 * The merged diff of each row, from the files, lines and merge count read for it.
 * @param totals the files, lines and merge counts, by row
 * @param totals.files the files each row's merges touched
 * @param totals.lines the lines each row's merges added and removed
 * @param totals.merges the merges each row has
 */
function totalsOf(totals: MergeTotals): Map<number, MergedDiff> {
  const diffs = new Map<number, MergedDiff>();
  for (const [row, count] of totals.merges) diffs.set(row, { files: totals.files.get(row)?.size ?? 0, lines: totals.lines.get(row) ?? 0, merges: count });
  return diffs;
}

function mergeEntry({ repository, entry, rows, files, lines, merges, run }: MergeEntryPr): void {
  const [hash, subject = ""] = entry.split("\t", 2);
  const row = rowOfMergeSubject(subject);
  if (row === undefined || !rows.has(row)) return;
  const stat = numstat(repository, hash, run);
  const seen = files.get(row) ?? new Set<string>();
  for (const { path } of stat) seen.add(`${repository}\0${path}`);
  files.set(row, seen);
  lines.set(row, (lines.get(row) ?? 0) + stat.reduce((total, { lines: added }) => total + added, 0));
  merges.set(row, (merges.get(row) ?? 0) + 1);
}

/**
 * The row a merge's branch was cut for: `agent/<slug>-<row>`. A tail naming another tracker (`…-agent-org-688`) is that tracker's row.
 * @param subject a merge commit's subject line
 */
export function rowOfMergeSubject(subject: string): number | undefined {
  const slug = MERGE_SUBJECT.exec(subject)?.[1];
  const digits = slug === undefined ? undefined : /-(\d+)$/.exec(slug);
  if (slug === undefined || digits === null || digits === undefined) return undefined;
  const before = slug.slice(0, digits.index);
  return OTHER_TRACKERS.some((tracker) => before.endsWith(tracker)) ? undefined : Number(digits[1]);
}

/**
 * `git diff --numstat <merge>^1 <merge>` less `.acceptance/` and `.changeset/`: the paths and the lines added plus removed of each (a binary file is 0 lines).
 * @param repository the checkout the merge is in
 * @param merge the merge commit's hash
 * @param run the git runner
 */
function numstat(repository: string, merge: string, run: Run): NumstatEntry[] {
  return run(repository, ["diff", "--numstat", `${merge}^1`, merge]).split("\n").filter((line) => line !== "").map((line) => {
    const [added, removed, ...path] = line.split("\t");
    return { path: path.join("\t"), lines: (Number(added) || 0) + (Number(removed) || 0) };
  }).filter(({ path }) => NOT_COUNTED.every((prefix) => !path.startsWith(prefix)));
}

/**
 * THE TABLE the CLI prints.
 * @param reading the whole accuracy reading to print
 */
export function formatRouteAccuracy(reading: AccuracyReading): string {
  if (reading.decisions === 0) return "no provider decisions in the log";
  const out: string[] = [
    `Routing provider accuracy: ${reading.decisions} decisions via jev on ${reading.rows} rows, each row once by its latest decision.`,
    `Measured ${reading.measured} rows; held out ${reading.heldOut.length}; no merged pull request ${reading.unjoined.length}. A rate needs at least ${MIN_SAMPLE} decisions.`,
    `Truth: score is the level of the nearest example in the criteria (files and changed lines); mechanical is at most ${MECHANICAL_MAX_FILES} files and ${MECHANICAL_MAX_LINES} changed lines. The answer scored is the one the provider gave.`,
  ];
  for (const questionReading of reading.questions) out.push(...questionRows(questionReading));
  out.push(...unmeasuredRows(reading));
  return out.join("\n");
}

/**
 * The rows of one scored question's section: the header, each confidence bucket, the two floor buckets, and the no-answer note.
 * @param reading the question's reading
 * @returns the rows to push
 */
function questionRows(reading: QuestionReading): string[] {
  const { question, buckets, underFloor, atOrOver, noAnswer } = reading;
  const isWithNear = question === "score";
  const nearCell = (bucket: Bucket) => isWithNear ? cell(bucket, "nearRate") : "";
  const rows = ["", question, `  ${"confidence".padEnd(16)}${"agrees with the diff".padEnd(26)}${isWithNear ? "within one level" : ""}`.trimEnd()];
  for (const bucket of buckets) rows.push(`  ${bucket.label.padEnd(16)}${cell(bucket, "rate").padEnd(26)}${nearCell(bucket)}`.trimEnd());
  rows.push(`  the floor, ${FLOOR}:`);
  for (const bucket of [underFloor, atOrOver]) rows.push(`    ${bucket.label.padEnd(14)}${cell(bucket, "rate").padEnd(26)}${nearCell(bucket)}`.trimEnd());
  if (noAnswer.length > 0) rows.push(`  no answer of the provider's to score on ${noAnswer.length} measured rows: ${rowsText(noAnswer.map((row) => ({ row, asks: 0 })))}`);
  return rows;
}

/**
 * The rows after the questions: the unmeasured questions, the held-out rows, the unjoined rows, the repeated rows, and the unreadable count.
 * @param reading the whole reading
 * @returns the rows to push
 */
function unmeasuredRows(reading: AccuracyReading): string[] {
  const rows: string[] = [];
  for (const { question, why } of reading.notMeasured) rows.push("", `${question}: NOT MEASURED (${why})`);
  if (reading.heldOut.length > 0) rows.push("", `Held out, named as an example in the criteria (${reading.heldOut.length}): ${rowsText(reading.heldOut)}`);
  if (reading.unjoined.length > 0) rows.push("", `No merged pull request found (${reading.unjoined.length}): ${rowsText(reading.unjoined)}`);
  if (reading.repeated.length > 0) rows.push("", `Asked more than once, counted once (${reading.repeated.length}): ${rowsText(reading.repeated)}`);
  if (reading.unreadable > 0) rows.push("", `${reading.unreadable} log line${reading.unreadable === 1 ? "" : "s"} could not be read and ${reading.unreadable === 1 ? "is" : "are"} not in this reading.`);
  return rows;
}

/**
 * THE JOIN AND THE READING, PURE. `decisions` are {@link routingDecisionsIn}'s, `merges` the merged diff of each row that has one. Each row counts once by its latest decision (ties by input order); a row
 * the criteria name is held out, a row without a merge is unjoined, and every other row's answers are scored against the diff.
 * A merged diff is the ground truth that already exists, since the criteria were themselves written from the merge that settled each answer.
 * @param decisions the provider's routing decisions, one per ask
 * @param merges the merged diff of each row that has one
 * @param options the criteria's view from {@link criteriaOf}, and the count of log lines that could not be read
 * @param options.criteria the criteria's view from {@link criteriaOf}
 * @param options.unreadable the count of log lines that could not be read
 */
export function routeAccuracy(decisions: readonly RoutingDecision[], merges: ReadonlyMap<number, MergedDiff>, options: AccuracyOptions): AccuracyReading {
  const { criteria, unreadable = 0 } = options;
  const { latest, asks } = latestOf(decisions);
  const joined = joinRows({ latest, merges, criteria });
  const questions = SCORED.map((question): QuestionReading => readQuestion({ question, measured: joined.measured, latest, merges, criteria }));
  return {
    ...summaryOf({ decisions, asks, joined }),
    questions,
    notMeasured: notMeasuredRows(),
    unreadable,
  };
}

function latestOf(decisions: readonly RoutingDecision[]): LatestDecisions {
  const latest = new Map<number, RoutingDecision>();
  const asks = new Map<number, number>();
  for (const decision of decisions) noteDecision(decision, latest, asks);
  return { latest, asks };
}

function noteDecision(decision: RoutingDecision, latest: Map<number, RoutingDecision>, asks: Map<number, number>): void {
  asks.set(decision.row, (asks.get(decision.row) ?? 0) + 1);
  const had = latest.get(decision.row);
  if (had === undefined || decision.at >= had.at) latest.set(decision.row, decision);
}

function joinRows({ latest, merges, criteria }: JoinInput): JoinedRows {
  const rows = latest.keys().toArray();
  const heldOut = rows.filter((row) => criteria.exampleRows.has(row));
  const unjoined = rows.filter((row) => !criteria.exampleRows.has(row) && !merges.has(row));
  const measured = rows.filter((row) => !criteria.exampleRows.has(row) && merges.has(row));
  return { rows, heldOut, unjoined, measured };
}

function summaryOf({ decisions, asks, joined }: SummaryInput) {
  return {
    decisions: decisions.length,
    rows: joined.rows.length,
    repeated: namedRows(joined.rows.filter((row) => (asks.get(row) ?? 0) > 1), asks),
    heldOut: namedRows(joined.heldOut, asks),
    unjoined: namedRows(joined.unjoined, asks),
    measured: joined.measured.length,
  };
}

function namedRows(rows: number[], asks: ReadonlyMap<number, number>): NamedRow[] {
  return rows.toSorted((a, b) => a - b).map((row) => ({ row, asks: asks.get(row) ?? 0 }));
}

function readQuestion({ question, measured, latest, merges, criteria }: ReadQuestionInput): QuestionReading {
  const tallies = BUCKET_LABELS.map((): Tally => ({ n: 0, agreed: 0, near: 0 }));
  const noAnswer: number[] = [];
  for (const row of measured) {
    const outcome = outcomeOf({ row, question, latest, merges, criteria });
    if (outcome === undefined) noAnswer.push(row);
    else tallies[outcome.bucket] = addOutcome(tallies[outcome.bucket], outcome);
  }
  return questionReadingOf({ question, tallies, noAnswer });
}

function outcomeOf({ row, question, latest, merges, criteria }: OutcomeInput): Outcome | undefined {
  const given = latest.get(row)?.answers[question];
  const diff = merges.get(row);
  if (given === undefined || diff === undefined) return undefined;
  const bucket = bucketOf(given.confidence);
  if (question === "score") return { bucket, ...scoreAnswer(given, diff, criteria) };
  return { bucket, agreed: (given.value === "yes") === isMechanicalDiff(diff) ? 1 : 0, near: 0 };
}

function addOutcome(tally: Tally, outcome: Outcome): Tally {
  return { n: tally.n + 1, agreed: tally.agreed + outcome.agreed, near: tally.near + outcome.near };
}

function questionReadingOf({ question, tallies, noAnswer }: QuestionReadingInput): QuestionReading {
  const isWithNear = question === "score";
    const floorAt = BUCKET_EDGES.length - 1;
  return {
    question,
    buckets: tallies.map((tally, i) => bucketFrom(BUCKET_LABELS[i], tally, { withNear: isWithNear })),
    underFloor: bucketFrom(`under ${edgeLabel(FLOOR)}`, sumTallies(tallies.slice(0, floorAt + 1)), { withNear: isWithNear }),
    atOrOver: bucketFrom(`${edgeLabel(FLOOR)} and over`, sumTallies(tallies.slice(floorAt + 1)), { withNear: isWithNear }),
    noAnswer: noAnswer.toSorted((a, b) => a - b),
  };
}

function notMeasuredRows(): AccuracyReading["notMeasured"] {
  return (Object.entries(NOT_MEASURED) as [keyof typeof NOT_MEASURED, string][]).map(([question, why]) => ({ question, why }));
}

function scoreAnswer(given: Given, diff: MergedDiff, criteria: Criteria): AnswerScore {
  const truth = truthScore(diff, criteria);
  if (truth === undefined || typeof given.value !== "number") return { agreed: 0, near: 0 };
  return { agreed: given.value === truth ? 1 : 0, near: Math.abs(given.value - truth) <= 1 ? 1 : 0 };
}

/**
 * The log scale a file or line count is read on, so one more file among many is a smaller step than one among few.
 * @param n the count to read
 */
const logScale = (n: number): number => Math.log(n + LOG_SCALE_OFFSET);
/**
 * The distance between a diff and an example, each of its two axes read on the log scale.
 * @param diff the files and lines the merged diff changed
 * @param example the example the distance is taken to
 */
const distanceTo = (diff: Pick<MergedDiff, "files" | "lines">, example: ExampleSize): number => Math.hypot(logScale(diff.files) - logScale(example.files), logScale(diff.lines) - logScale(example.lines));
/**
 * The total of several buckets, each of its counts added up.
 * @param list the buckets to add up
 */
const sumTallies = (list: readonly Tally[]): Tally => {
  let total: Tally = { n: 0, agreed: 0, near: 0 };
  for (const tally of list) total = addTally(total, tally);
  return total;
};
const addTally = (total: Tally, tally: Tally): Tally => ({ n: total.n + tally.n, agreed: total.agreed + tally.agreed, near: total.near + tally.near });

/**
 * THE SCORE A DIFF EARNS: the level of the nearest example by files and lines each on a log scale, the lower level on a tie. The nearest example names the level, since the levels' examples overlap on each axis taken alone.
 * @param diff the files and lines the merged diff changed
 * @param criteria the criteria's view from {@link criteriaOf}
 * @param criteria.scoreExamples each score level's example sizes, in level order
 */
export function truthScore(diff: Pick<MergedDiff, "files" | "lines">, { scoreExamples }: Pick<Criteria, "scoreExamples">): number | undefined {
  const candidates = scoreExamples.flatMap((examples, index) => examples.map((example): NearestLevel => ({ level: index + 1, distance: distanceTo(diff, example) })));
  let best: NearestLevel | undefined;
  for (const candidate of candidates) {
    if (best === undefined || candidate.distance < best.distance) best = candidate;
  }
  return best?.level;
}

/**
 * THE CRITERIA'S VIEW from `engineer-route.ts`'s data: each score level's examples as sizes (`"11 files, +404 -31"` is 11 files and 435 lines; an example whose merge text is not a size, such as a row that
 * had no diff of its own, has none), and the a11ign rows every example names. `others` are the options of the three other questions, whose examples were sent in the same request.
 * Those rows are held out of the reading: the provider was shown their answers with the examples, so their decisions prove nothing.
 * @param data the criteria's data from `engineer-route.ts`
 * @param data.score each score level's examples
 * @param data.others the options of the three other questions
 */
export function criteriaOf({ score, others }: CriteriaData): Criteria {
  const sizeOf = ({ merged }: CriteriaExample): ExampleSize[] => {
    const [, files, added, removed] = SIZE_TEXT.exec(merged) ?? [];
    return files === undefined ? [] : [{ files: Number(files), lines: Number(added) + Number(removed) }];
  };
  const named = [...score, ...others].flatMap((holder) => holder.examples.map(({ row }) => ROW_NAME.exec(row)?.[1])).filter((n): n is string => n !== undefined);
  return { scoreExamples: score.map((level) => level.examples.flatMap(sizeOf)), exampleRows: new Set(named.map(Number)) };
}

/**
 * THE PROVIDER'S ROUTING DECISIONS out of the decision log, a line being its raw text or already parsed. Only a `model-routing` REQUEST that was `via: "jev"` is one: an outcome line carries no answers, and a
 * request every answer of which failed (`via: "none"`) is the provider not answering. A line that names a request and is not the shape `decision-provider` writes is counted, not dropped.
 * @param lines the decision log's lines, each its raw text or already parsed
 */
export function routingDecisionsIn(lines: readonly unknown[]): DecisionsRead {
  const decisions: RoutingDecision[] = [];
  let unreadable = 0;
  for (const raw of lines) {
    const reading = readLogLine(raw);
    if (reading.kind === "unreadable") unreadable += 1;
    else if (reading.kind === "decision") decisions.push(reading.decision);
  }
  return { decisions, unreadable };
}

/**
 * Whether a parsed log line is a `model-routing` request the provider was asked by (`via: jev`), with the answers it carries.
 * @param line the parsed line
 */
const isRequestLine = (line: unknown): line is AnsweredLine => isRecord(line) && isRecord(line.answers) && isJevRequestUse(line);
/**
 * Whether a log line names a `model-routing` use that the provider was asked by.
 * @param line the parsed line
 */
const isJevRequestUse = (line: Record<string, unknown>): boolean => line.use === "model-routing" && line.via === "jev";

function readLogLine(raw: unknown): LogLineReading {
  if (typeof raw === "string" && raw.trim() === "") return { kind: "skip" };
  const parsed = typeof raw === "string" ? parseDecision(raw) : { ok: true, line: raw };
  if (!parsed.ok) return { kind: "unreadable" };
  const line = parsed.line;
  if (!isRequestLine(line)) return { kind: "skip" };
  const row = typeof line.id === "string" ? Number(ROW_ID.exec(line.id)?.[1]) : NaN;
  if (!Number.isSafeInteger(row) || typeof line.at !== "number") return { kind: "unreadable" };
  return { kind: "decision", decision: { row, at: line.at, answers: answersOf(line.answers) } };
}

function answersOf(raw: Record<string, unknown>): RoutingDecision["answers"] {
  const answers: RoutingDecision["answers"] = {};
  for (const question of SCORED) {
    const given = givenOf(raw[question]);
    if (given !== undefined) answers[question] = given;
  }
  return answers;
}

function parseDecision(raw: string): ParsedDecision {
  try { return { ok: true, line: JSON.parse(raw) }; } catch { return { ok: false }; }
}

/**
 * The provider's answer to one question, or `undefined` when it gave none: a held-back answer is its `asked`, and an answer with no confidence was never the provider's.
 * @param raw one question's answer as the log wrote it
 */
function givenOf(raw: unknown): Given | undefined {
  if (!isRecord(raw) || typeof raw.confidence !== "number" || !Number.isFinite(raw.confidence)) return undefined;
  const value = raw.fellBack === true ? raw.asked : raw.value;
  return typeof value === "string" || typeof value === "number" ? { value, confidence: raw.confidence } : undefined;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main();
