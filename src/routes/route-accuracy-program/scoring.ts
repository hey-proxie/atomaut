/** THE JOIN AND THE READING: each row's latest answers scored against its merged diff, bucketed by confidence. PURE. */
import type { AccuracyOptions, AccuracyReading, AnswerScore, Bucket, BucketOptions, Criteria, ExampleSize, Given, JoinedRows, JoinInput, LatestDecisions, MergedDiff, NamedRow, NearestLevel, Outcome, OutcomeInput, QuestionReading, QuestionReadingInput, ReadQuestionInput, RoutingDecision, SummaryInput, Tally } from "../route-accuracy.types.ts";
import { SCORED } from "./decision-log.ts";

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
const LOG_SCALE_OFFSET = 1;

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
