// @ts-check
import type { PullFeedback, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { QueueStep } from "../pr-state-machine/merge-queue-types.types.ts";
import type { RunAnswer, RunRead } from "../queue-returns/queue-returns.types.ts";

/** A pull request the watch read open. */
export type Pull = Readonly<{ url: string; read: PullFeedback }>;

/** What a pass over one pull request's removals found: the lines of a fix round or of a conflict round, if one is due, and the record the entry should hold for it (none: drop what it held). */
export type PullAnswer = Readonly<{ feedback?: string; conflict?: string; record?: QueueHead }>;

/** What the passes over the open pull requests have gathered so far, before they are answered as a whole. */
export type Gathered = { feedback: string[]; conflict: string[]; heads: Record<string, QueueHead>; withoutRound: Record<string, QueueHead> };

/** What a pass over a run's removals found. */
export type QueueAnswer = Readonly<{
  /** The failed `merge_group` runs for the round that answers them, or null: red checks, in kind, so an unwatched run at its round cap is handed to a person with them. */
  feedback: string | null;
  /** The conflicts the queue removed pull requests for, for the round that answers them, or null: conflicts, in kind, so a round is queued only where one is left. */
  conflict: string | null;
  /** Everything the board has answered, for the pull requests still open, with this pass's answers added: the whole record, as the entry should hold it. */
  heads: Readonly<Record<string, QueueHead>>;
  /** The same without the answers that are a round: what is recorded when no round is queued, so a removal whose round did not start is answered again. */
  withoutRound: Readonly<Record<string, QueueHead>>;
}>;

/** The run and the pull request whose answer is made, with the record the entry held for it. */
export type AnswerPullInput = { pull: Pull; kept: QueueHead | undefined };

/** The address of a pull request, its counted removals and the step the queue asks the board to take for it. */
export type QueueStepInput = { url: string; removals: readonly QueueRemoval[]; step: PendingStep & Readonly<{ read?: RunRead }> };

/** A step the board has to make before the queue's machine answers. */
export type PendingStep = Exclude<QueueStep, { do: "answer" }>;

/** What the queue's machine is given for one pull request, with the run already read for its newest removal. */
export type MachineInput = Readonly<{ pull: Pull; known: QueueHead | undefined; read: RunAnswer["read"] }>;

/** The reason, the actor and the card's note of one removal, which a test checks is named on the card. */
export type ReasonNamedCase = { ctx: PoolContext; reason: QueueRemoval["reason"]; actor: QueueRemoval["actor"]; note: string };
