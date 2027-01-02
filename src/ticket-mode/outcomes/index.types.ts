import type { CompetitionCost } from "../competition/board/board.types.ts";

/** Token counts of one turn or round: input, output, cache reads and the two kinds of cache write. */
export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number };

/** Tokens by the model that spent them: a session that changes model mid-run is priced by each. */
export type ModelTokens = Readonly<Record<string, Tokens>>;

/** One model turn of a transcript: its API message id, when its last block was written, the model that answered it and its usage. */
export type Turn = Readonly<{ id: string; at: number; model: string; tokens: Tokens }>;

/** A line of a transcript that was skipped because it is not JSON: where it is, the time it is filed under (`NaN` when nothing before it states one), and whether it could have held a usage figure. */
export type CutLine = Readonly<{ file: string; line: number; at: number; canHoldUsage: boolean }>;

/** What a round or review says of the lines it skipped: how many, and that its tokens are a lower bound when one of them could have held a usage figure. Both are absent when there is nothing to say. */
export type SkippedMark = Readonly<{ skippedLines?: number; lowerBound?: true }>;

/** What reading a transcript gave: its turns, or why it could not be read. `noTurns` marks that there was none to read, rather than one that failed to be read. */
export type TranscriptRead = Readonly<{ turns: readonly Turn[]; skipped?: readonly CutLine[] }> | Readonly<{ unreadable: string; noTurns?: boolean }>;

/** One row of a price table: dollars per million tokens for the models it matches, by `prefix` (a Claude id) or by exact `model` (any other vendor's). */
export type PriceRow = Readonly<{ prefix?: string; model?: string; input: number; output: number; cacheRead: number; maxPrompt?: number }>;

/** How one round of a run ended: when it started and ended, the outcome kind, the Claude session it ran in, and the tokens it spent, or why they could not be read. */
export type OutcomeRound = Readonly<{
  startedAt: number | null;
  endedAt: number;
  outcome: string;
  session?: string;
  /** The tokens the round's own turns spent, by model; absent when its transcript could not be read, which is `unread`, never 0. */
  tokens?: ModelTokens;
  unread?: string;
}> & SkippedMark;

/**
 * One review the reviewer posted on a pull request of the run (A11-430): the pull request and head it reviewed, its verdict, when it was posted, when the board recorded it, and the Codex tokens it spent,
 * by model, or why they could not be read (`unread`, never 0). A review owns the reviewer's turns made since the review of the same pull request before it, so none is counted twice.
 */
export type OutcomeReview = Readonly<{ pr: string; head: string; verdict: string; posted: number; at: number; tokens?: ModelTokens; unread?: string }> & SkippedMark;

/**
 * What a run carries from round to round: when it first started, its rounds so far, the reviews of its pull requests so far, and the batch it was planned in, when its latest round was a
 * batch's, so a record a review appends keeps it.
 */
export type OutcomeRun = Readonly<{ since: number; rounds: readonly OutcomeRound[]; reviews?: readonly OutcomeReview[]; batch?: OutcomeBatch }>;

/** The batch a ticket's run planned it in: the batch's name, the ticket's place in it (from 1) and how many tickets shared the run's tokens. */
export type OutcomeBatch = Readonly<{ id: string; share: number; of: number }>;

/** One run's outcome record, as the log holds it. */
export type OutcomeRecord = Readonly<{
  v: 1;
  /** The run: its ticket and first start, `<key>@<ms>`. */
  run: string;
  ticket: string;
  at: number;
  model: string;
  effort: string;
  repos: readonly string[];
  labels: readonly string[];
  batch?: OutcomeBatch;
  /** The run's pull requests by address; absent on a record written before step 2 of A11-430, which is read as none. */
  prs?: readonly string[];
  rounds: readonly OutcomeRound[];
  /** The reviews the reviewer posted on its pull requests; absent when none has been. */
  reviews?: readonly OutcomeReview[];
  /** How the run's latest round ended. */
  final: string;
  /** How many of its rounds ended handing it to a person. */
  needsYou: number;
  /** What the run's competition of two builds used, the loser's included (HEY-641); absent for a run that had none. */
  competition?: CompetitionCost;
  /** The time its rounds ran, added up: the waits between rounds are not the run's. */
  wallMs: number;
  /** Set when a round or review skipped a line that could have held a usage figure: its tokens are then at least these. */
  lowerBound?: true;
  /** The tokens of every round that could be read, by model. */
  tokens: ModelTokens;
  /** The reviewer's tokens of every review that could be read, by model; absent when no review has been. */
  reviewerTokens?: ModelTokens;
}>;

/** What a run is known by apart from its rounds. */
export type OutcomeSubject = Readonly<{ ticket: string; model: string; effort: string; repos: readonly string[]; labels: readonly string[]; prs: readonly string[]; competition?: CompetitionCost }>;
