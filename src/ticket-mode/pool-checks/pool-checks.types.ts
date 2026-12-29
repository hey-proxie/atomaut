// @ts-check
import type { FailingCheck, PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { CheckStep } from "../pr-state-machine/red-check-transitions.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ForeignReds, ForeignRedsRead } from "./pool-foreign-checks.types.ts";

/** The open pull requests of a run's pass, each with what the board read of it, and the checks that fail where the run's files are not. */
export type AnswerChecksGiven = Readonly<{ open: readonly Readonly<{ url: string; read: PullFeedback }>[]; foreign?: ForeignReds }>;

/** What a pass over a run's red checks found: the feedback a round answers, or null, and the heads the checks were answered at. */
export type CheckAnswer = Readonly<{
  /** The failing checks and their log lines for the round that answers them, or null when no check needs a worker. */
  feedback: string | null;
  /** Everything the board has answered, for the pull requests still open, with this pass's answers added: the whole record, as the entry should hold it. */
  heads: Readonly<Record<string, CheckHead>>;
  /** The same without the answers that are a round: what is recorded when no round is queued, so a rerun already made is not made again. */
  withoutRound: Readonly<Record<string, CheckHead>>;
  /** Whether every round this pass starts answers only checks that count toward no cap (A11-343): the ticket's Decisions call them unrelated, or a rerun already found them red again. False when no round starts. */
  uncounted: boolean;
}>;

/** An open pull request and what the board read of it. */
export type OpenPull = Readonly<{ url: string; read: PullFeedback }>;

/** The options of a held pull request's answer in a test: the checks red elsewhere, and the run that is answered (the held one by default). */
export type HeldAnswerOptions = { reds: ForeignReds; entry?: Entry };

/** The open pull requests of a test's rerun-aware answer and the checks red elsewhere, when known. */
export type RerunGiven = { open: AnswerChecksGiven["open"]; reds?: ForeignReds };

/** The pool's context, the run, the open pull request and the checks that fail where the run's files are not: what one pull request's answer is made from. */
export type PullAnswerInput = { ctx: PoolContext; entry: Entry; pull: OpenPull; foreign: ForeignReds };

/** What the board does about one pull request's red checks: the lines a round answers, and the record for its head, or null. */
export type PullAnswer = { lines: string[]; answer: CheckHead | null };

/** What one pass over the open pull requests has answered so far, as `answerChecks` returns it. */
export type PassAnswers = { lines: string[]; heads: Record<string, CheckHead>; withoutRound: Record<string, CheckHead>; rounds: CheckHead[] };

/** What a watch of one open pull request's red checks reads from: the pool, the run, the pull request, its record at this head and the foreign reds. */
export type RedsWatch = { ctx: PoolContext; entry: Entry; pull: OpenPull; known: CheckHead | undefined; foreign: ForeignReds };

/** A watch of a pull request whose head the host says, which is what a red check is answered at. */
export type HeadedWatch = RedsWatch & { head: string };

/** A watch of the red logs, with the foreign reds read and the held record it is answered from. */
export type LogsRead = HeadedWatch & { reds: ForeignRedsRead; heldRecord: CheckHead | undefined; why?: string };

/** The run, the pull request and the step whose flakes are written, for the flake log. */
export type FlakeWrite = { ctx: PoolContext; entry: Entry; url: string; step: Extract<CheckStep, { do: "record-pass" }> };

/** What the answer of a finished step is made from: the run, the pull request, its checks outside the run, the step and the record held before. */
export type FinishInput = { entry: Entry; url: string; outside: readonly FailingCheck[]; step: CheckStep; previous?: CheckHead };

/** The pool's context, the run, the record held for the pull request at its head, and the step the board takes for it. */
export type PerformInput = { ctx: PoolContext; entry: Entry; known: CheckHead | undefined; step: CheckStep; failedAt: number | null };

/** A step the board takes that is logged and recorded: a rerun, or a name for a person. */
export type LoggedStep = Extract<CheckStep, { do: "rerun" | "name" }>;

/** A round whose replies are read: the pull request's address, and what marks them as read. */
export type RepliesRound = Readonly<{ url: string; mark: string }>;
