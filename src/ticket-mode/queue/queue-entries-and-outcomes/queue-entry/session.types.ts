/** Part of a queue entry (`../queue-entry.types.ts`): the sessions and decisions of a run: review, feedback, talk and what a person was asked. Types only. */
import type { WaitOn } from "../../../board-view/view-types-and-filters.ts";
import type { RoundScope } from "../../rounds/round-scope.types.ts";
import type { ApprovedPull } from "../../run-log.types.ts";
import type { Entry } from "../queue-entry.types.ts";
import type { PullRequest } from "../run-outcome.types.ts";

/** The fields of a queue entry for the sessions and decisions of a run: review, feedback, talk and what a person was asked. */
export type EntrySession = Readonly<{
  /**
   * Set on a queued review round or talk session that a working agent in another workspace holds back, because that agent holds the run's Claude session or its herdr
   * name (A11-154): what the board says it waits for. Cleared when the agent ends, and when the run starts.
   */
  sessionWait?: string;
  /** Set on a queued run that does not fit the host now (HEY-143): why it waits, in full and in a few words. Every pass asks again. */
  fitWait?: Readonly<{ wait: string; brief: string; on?: WaitOn; givesWay?: true }>;
  /** Set on a review round or talk session started after the board closed the leftover of an earlier session beside it: what it closed. Dropped when the run ends. */
  sessionNote?: string;
  /** The Claude session the run's worker used, saved when the run ended, so a review run can resume the worker that wrote the code. */
  session?: string;
  /** Set on a review run: the pull requests a person approved, which the run marks ready and sees through their review. See {@link approve}. */
  review?: readonly PullRequest[];
  /** Set on a review round the board started on its own: the new feedback it answers. See {@link feedbackRound}. */
  feedback?: string;
  /** Set on a round the board queued for words that name its pull requests (HEY-694): which of the run's open pull requests it leaves unheld, and which it need not hold at once. */
  roundScope?: RoundScope;
  /** Set on a review round a person asked for with Respond to review: it answers the pull requests' current feedback. See {@link respond}. */
  asked?: boolean;
  /** Set on a review round that answers a change of the ticket's Decisions, one the board started for it (A11-305) or one already waiting when they changed (HEY-135): it makes the pull requests meet the new lines, or replies quoting why they already do, and it waits ahead of the queued runs. See {@link decisionsRound}. */
  decisions?: boolean;
  /** The first line of the Decisions a round already queued gained (HEY-305): no `round` event names it, so a round dropped unstarted says it from here. */
  decisionsAsked?: string;
  /** Set on a queued review round while the pool's last look has every open pull request of it approved (HEY-325): the board's words for its place say it is for an approved pull request. */
  approvedPulls?: true;
  /** Set on a finished run whose Decisions round ended with no worker, because the reviewer approved these heads after reading the decision (HEY-325): the card says so. A round of the run drops it. */
  decisionsSettled?: Readonly<{ pulls: readonly ApprovedPull[] }>;
  /**
   * Set on a finished run whose ticket's Decisions gained lines that no round has answered yet (A11-305): when the board noticed, and the lines. The first-merge-flow card waits while it is set, since the pull request is about to change. A round
   * of the run drops it (a round is built from the fields it names), and so does a ticket whose Decisions read as the run was briefed with again.
   */
  decisionsPending?: Readonly<{ at: number; added: readonly string[] }>;
  /**
   * A person opened this run's saved session to talk to its agent (a draft they have a problem with, or a planner's question they will answer). The run
   * starts again in the same session, with a prompt that says a person is here, and ends as any run does.
   */
  talk?: boolean;
  /** The finished run a talk session replaced, which goes back on the board when the session cannot start. */
  talkFrom?: Omit<Entry, "talkFrom">;

}>;
