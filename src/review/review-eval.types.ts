/** A verdict: `convinced` or `not convinced`, as the blind read or the reviewer gives it. */
export type Label = "convinced" | "not convinced";

/** One pull request of a set: `repo` is `owner/name`, `label` the blind verdict, `recorded` a folder of the recorded pull requests (HEY-302), `decided` one replayed with its ticket's `decision.md`, and `asReviewer` one asked with the reviewer plugin's words too (HEY-452). */
export type EvalPr = { repo: string; number: number; label: Label; recorded?: string; decided?: boolean; asReviewer?: boolean; };

/** What the reviewer plugin's words are asked for: the pull request and the head, and the ticket's contract and Decisions. */
export type ReviewerWordsRequest = { number: number; head: string; doneWhen: string | null; decisions?: string; };

/** A row (a ticket) as the review reads it: its title and its body. */
export type Row = { title: string; body: string; };

/** A pull request as the review reads it: its title and body, and the two commits its diff runs between. */
export type PullRequest = { title: string; body: string; baseRefOid: string; headRefOid: string; };

/** What one pull request's evaluation came to: the verdict it got, whether it agreed with the label, the note, and the reply. */
export type Result = { pr: EvalPr; got: Label | null; agreed: boolean; note: string; reply: string | null; };

/** The request the reviewer is handed: the tree it works in, the prompt, and the model and effort it runs at. */
export type ReviewRequest = { cwd: string; prompt: string; model: string; effort: string; };

/** The reads and the reviewer an evaluation is given: the seams that keep the harness offline. */
export type EvalDependencies = {
  readPullRequest: (repository: string, number: number) => PullRequest;
  readRow: (repository: string, number: number) => Row;
  readDiff: (repository: string, base: string, head: string) => string;
  /** Put the tree of `sha` in the (empty, existing) `directory`. */
  checkout: (repository: string, sha: string, directory: string) => void;
  /** Ask the reviewer, working in `cwd`, and return its last message. */
  review: (options: ReviewRequest) => Promise<string>;
  /** The reviewer plugin's words for a set that measures them. The script supplies them, so `src/` imports no plugin at run time. */
  reviewerWords?: (request: ReviewerWordsRequest) => string;
};

/** How many pull requests agreed out of how many were counted. */
export type AgreementCount = { agreed: number; total: number; };

/** The agreement over a run: over all its pull requests, over the not-convinced ones, and whether it clears the requirement. */
export type Score = { agreed: number; total: number; negatives: AgreementCount; pass: boolean | null; };

/** A requirement asked with `--require N/M`: at least `need` agreements out of `of` pull requests. */
export type Requirement = { need: number; of: number; };

/** Where a line of text is said: a report, or a refusal. */
export type TextSink = (text: string) => void;

/** The seams `main` reports through, and where its scratch trees and skill come from. */
export type MainIo = { out?: TextSink; err?: TextSink; workDir?: string; skillSource?: string; };

/** The seams a run reports through, and where its scratch trees and skill come from. */
export type RunIo = { out: TextSink; workDir?: string; skillSource?: string; };

/** What the flags asked for: the flags as parsed, the requirement, and the pull requests chosen. */
export type Plan = { options: Map<string, string>; require: Requirement | null; chosen: EvalPr[]; };

/** The flags taken so far, and the seam a refusal is said through. */
export type FlagSeams = { options: Map<string, string>; err: TextSink; };

/** The parsed request: its flags, the set it names, and the requirement it asks. */
export type ParsedRequest = { options: Map<string, string>; set: EvalPr[]; require: Requirement | null; };

/** The requirement asked of a run, or `null` when none was asked. */
export type RequireAsk = { require: Requirement | null; };

/** What the report is built from: the requirement asked, if any, and the reviewer's model and effort. */
export type ReportRun = { require: Requirement | null; model: string; effort: string; };

/** The pull request, the row it closes and the diff, as they are written to the files the reviewer reads. */
export type WrittenInputs = { pr: PullRequest; row: Row; diff: string; };

/** The pull request and the row it closes, as an evaluation reads them. */
export type ReviewInputs = { pull: PullRequest; row: Row; };

/** The two commits a recorded pull request's diff runs between, as its `fixture.json` holds them. */
export type FixtureCommits = { baseRefOid: string; headRefOid: string; };

/** The row a pull request closes: its repository and its number. */
export type ClosedRow = { repo: string; number: number; };

/** The scratch folder of one evaluation, and the checkout's tree inside it. */
export type ScratchPlace = { dir: string; tree: string; };

/** The paths of the files a reviewer reads: the pull request, the row and the diff. */
export type WrittenPaths = { pullRequest: string; row: string; diff: string; };

/** The inputs of the reviewer's prompt: the files it reads, and the skill it follows. */
export type PromptInputs = WrittenPaths & { skill: string; words?: string; };

/** The options of one evaluation: its scratch parent, the reviewer's model and effort, and the skill to install. */
export type EvaluateOptions = { workDir: string; model: string; effort: string; skillSource?: string; };

/** A job of a pool: what a single item becomes. */
export type PooledWork<T, R> = (item: T) => Promise<R>;

/** What the reviewer saw of a run: the prompt it was given, and whether the skill under test was in its tree. */
export type SeenReview = { prompt: string; skill: boolean; };

/** The fake reads and reviewer of a test world, with the prompts the reviewer was asked recorded in `asked`. */
export type RecordingDependencies = EvalDependencies & { asked: string[]; };

/** A reviewer: it is given the request the reviewer runs with, and answers its last message. */
export type ReviewerFunction = (options: ReviewRequest) => string;

/** How a recorded case is read: with its `decision.md` on the ticket when `isDecided`. */
export type RecordedCase = { isDecided?: boolean; };

/** What the replay script loads of the reviewer plugin's entry: its words for a first review. */
export type ReviewerWordsModule = { reviewWords: (gateWords: string, brief: { doneWhen: string | null; decisions?: string }) => string; };
