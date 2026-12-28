// @ts-check
import type { PullFeedback, QueueFailure, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { QueueStep, ReadJob } from "../pr-state-machine/merge-queue-types.types.ts";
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

/** What the code host answers a hold or a release of a pull request: whether the label is now as asked. */
export type HoldCall = (holdFromQueue: NonNullable<PoolContext["codeHost"]["holdFromQueue"]>) => Promise<boolean>;

/** The run and the pull request whose answer is made, with the record the entry held for it. */
export type AnswerPullInput = { pull: Pull; kept: QueueHead | undefined };

/** The address of a pull request and the step the queue asks the board to take for it. */
export type QueueStepInput = { url: string; step: PendingStep & Readonly<{ read?: RunRead }> };

/** A step the board has to make before the queue's machine answers. */
export type PendingStep = Exclude<QueueStep, { do: "answer" }>;

/** What the queue's machine is given for one pull request, with the run already read for its newest removal. */
export type MachineInput = Readonly<{ pull: Pull; known: QueueHead | undefined; read: RunAnswer["read"] }>;

/** The step that reads the jobs of a failed run. */
export type ReadJobsStep = Extract<QueueStep, { do: "read-jobs" }>;

/** The step that writes the flakes of a rerun that passed. */
export type FlakesStep = Extract<QueueStep, { do: "record-flakes" }>;

/** The address of a pull request and the flakes step the queue asks the board to write for it. */
export type FlakesInput = { url: string; step: FlakesStep };

/** The step that reads why a pull request was removed from the queue, with the run when it was read already (`read`). */
export type ReadFailureStep = Pick<Extract<QueueStep, { do: "read-failure" }>, "removal" | "count" | "prior"> & Readonly<{ read?: RunRead }>;

/** What the brief of a removal from the queue is made from: the pull request, why it was removed, the failure read and the history of its rounds. */
export type FailedBriefInput = { pull: Pull; removal: QueueRemoval; failure: QueueFailure | null; read: Readonly<{ own: readonly ReadJob[]; infrastructure: readonly ReadJob[] }>; history: Readonly<{ rearms: number; willRearm: boolean; earlier?: QueueHead }> };

/** The reason, the actor and the card's note of one removal, which a test checks is named on the card. */
export type ReasonNamedCase = { ctx: PoolContext; reason: QueueRemoval["reason"]; actor: QueueRemoval["actor"]; note: string };

/** A workflow run asked for: its repository and id. */
export type RunAsked = Readonly<{ repository: string; id: number }>;

/** The run of a step's removal, when it was read already. */
export type WithRunRead = Readonly<{ read?: RunRead }>;
