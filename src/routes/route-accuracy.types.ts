import type { NOT_MEASURED } from "./route-accuracy-program/scoring.ts";

/** The question a scored answer is for: the score level, or whether the change is mechanical. */
export type Scored = "score" | "mechanical";

/** The provider's own answer to one question and how sure it was; absent when it gave none (a 422, a refusal, a timeout, an unreadable answer). */
export type Given = { value: string | number; confidence: number };

/** One routing decision of the provider, with the time it was made and the answers it gave, by question. */
export type RoutingDecision = { row: number; at: number; answers: Partial<Record<Scored, Given>> };

/** What a row's merged pull requests changed: the files (a file touched twice once) and the lines added plus removed, with how many merges that is. */
export type MergedDiff = { files: number; lines: number; merges: number };

/** The size of one example in the criteria: its files, and the lines added plus removed. */
export type ExampleSize = { files: number; lines: number };

/** The criteria as this reading needs them: each score level's examples' sizes, in level order, and every row an example names. */
export type Criteria = { scoreExamples: readonly (readonly ExampleSize[])[]; exampleRows: ReadonlySet<number> };

/** One confidence bucket of a question: its sample, how many agreed, how many were within one level, and the rates printed for it. */
export type Bucket = { label: string; n: number; agreed: number; /** Score only: within one level of the truth. */ near: number | undefined; /** `undefined` under {@link MIN_SAMPLE}. */ rate: number | undefined; nearRate: number | undefined };

/** The reading of one scored question: its confidence buckets, the two floor buckets, and the rows with no answer. */
export type QuestionReading = { question: Scored; buckets: Bucket[]; underFloor: Bucket; atOrOver: Bucket; /** Rows whose latest decision carried no answer of the provider's for this question. */ noAnswer: number[] };

/** The whole accuracy reading that the CLI prints. */
export type AccuracyReading = {
  /** Decisions that were the provider's (`via` jev), and the rows they are on. */
  decisions: number;
  rows: number;
  /** A row asked more than once, with its ask count. Every row counts once, by its LATEST decision. */
  repeated: { row: number; asks: number }[];
  heldOut: { row: number; asks: number }[];
  unjoined: { row: number; asks: number }[];
  /** Rows joined to a merged diff and not held out: the ones every reading below is over. */
  measured: number;
  questions: QuestionReading[];
  notMeasured: { question: keyof typeof NOT_MEASURED; why: string }[];
  /** Log lines of this use that looked like a decision and could not be read. */
  unreadable: number;
};

/** An example of the criteria, by the row it names and the merge text it was written from. */
export type CriteriaExample = { row: string; merged: string };

/** The criteria's data from `engineer-route.ts`: each score level's examples, and the examples of the other questions. */
export type CriteriaData = { score: readonly { examples: readonly CriteriaExample[] }[]; others: readonly { examples: readonly CriteriaExample[] }[] };

/** The counts of one bucket while the reading is being made. */
export type Tally = { n: number; agreed: number; near: number };

/** The options a confidence bucket is built with: whether its near-agreement is printed. */
export type BucketOptions = { withNear: boolean };

/** The git runner: it reads one checkout's output for the arguments given. */
export type Run = (repository: string, commandArguments: string[]) => string;

/** The options of reading the merges: the ref read, and the git runner. */
export type MergesOptions = { ref?: string; run?: Run };

/** The arguments of merging one merge commit into the rows' diffs. */
export type MergeEntryPr = Readonly<{ repository: string; entry: string; rows: ReadonlySet<number>; files: Map<number, Set<string>>; lines: Map<number, number>; merges: Map<number, number>; run: Run; }>;

/** One answer of one question, scored against the diff of its row: its confidence bucket, and whether it agreed and was near. */
export type Outcome = { bucket: number; agreed: number; near: number };

/** The decisions and the repositories of a run. */
export type DecisionsAndRepos = { decisions: RoutingDecision[]; repos: string[] };

/** The options of the reading: the criteria, and the count of log lines that could not be read. */
export type AccuracyOptions = { criteria: Criteria; unreadable?: number };

/** The latest decision of each row, and how many times each row was asked. */
export type LatestDecisions = { latest: Map<number, RoutingDecision>; asks: Map<number, number> };

/** The rows of a reading, split by how they were joined to the criteria and the merges. */
export type JoinedRows = { rows: number[]; heldOut: number[]; unjoined: number[]; measured: number[] };

/** The input of a join: the latest decisions, the merged diffs and the criteria. */
export type JoinInput = { latest: ReadonlyMap<number, RoutingDecision>; merges: ReadonlyMap<number, MergedDiff>; criteria: Criteria };

/** The input of the summary of a reading. */
export type SummaryInput = { decisions: readonly RoutingDecision[]; asks: ReadonlyMap<number, number>; joined: JoinedRows };

/** The input of reading one scored question. */
export type ReadQuestionInput = { question: Scored; measured: number[]; latest: ReadonlyMap<number, RoutingDecision>; merges: ReadonlyMap<number, MergedDiff>; criteria: Criteria };

/** The input of scoring one row's answer to one question. */
export type OutcomeInput = { row: number; question: Scored; latest: ReadonlyMap<number, RoutingDecision>; merges: ReadonlyMap<number, MergedDiff>; criteria: Criteria };

/** The input of building one question's reading from its tallies. */
export type QuestionReadingInput = { question: Scored; tallies: Tally[]; noAnswer: number[] };

/** One line of the decision log, read: skipped, unreadable, or a routing decision. */
export type LogLineReading = { kind: "skip" } | { kind: "unreadable" } | { kind: "decision"; decision: RoutingDecision };

/** One line of the decision log, parsed, or not. */
export type ParsedDecision = { ok: true; line: unknown } | { ok: false };

/** The agreement and nearness of one scored answer, without its bucket. */
export type AnswerScore = { agreed: number; near: number };

/** One line of a numstat: the path of a changed file, and the lines added plus removed. */
export type NumstatEntry = { path: string; lines: number };

/** The level nearest a diff among the criteria's examples, and how far it is from them. */
export type NearestLevel = { level: number; distance: number };

/** The options of a run of level-3 rows in a test: the answers given in turn, and the confidence each decision carries. */
export type Level3Options = { values: number[]; confidence: number };

/** A run of level-3 rows in a test: their decisions, and their merged diffs. */
export type Level3Rows = { decisions: RoutingDecision[]; merges: [number, MergedDiff][] };

/** A row with the number of times it was asked. */
export type NamedRow = { row: number; asks: number };

/** The decisions read from a log, and how many of its lines could not be read. */
export type DecisionsRead = { decisions: RoutingDecision[]; unreadable: number };

/** A parsed decision-log line that carries answers, by question. */
export type AnsweredLine = Record<string, unknown> & { answers: Record<string, unknown> };

/** The files, lines and merge counts read for each row, by row number. */
export type MergeTotals = { files: ReadonlyMap<number, ReadonlySet<string>>; lines: ReadonlyMap<number, number>; merges: ReadonlyMap<number, number> };
