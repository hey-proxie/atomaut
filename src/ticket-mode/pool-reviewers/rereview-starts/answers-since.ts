// @ts-check
/** What has answered a review since the head's last look: the description, the Decisions, the plan and the person's session. */
import { attempt } from "../../../lib/attempt.ts";
import type { Review } from "../../../plugins/contracts/code-host/review.types.ts";
import type { ReviewBodyLine, ReviewerReply } from "../../../plugins/contracts/reviewer.types.ts";
import { automaticAnswerSince } from "../../auto-answers/person-decision.ts";
import { SESSION_AUTHOR } from "../../decisions/answered-question.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { messageOf } from "../../pool/pool-state.ts";
import { isPlanUnreadable, planDecisions } from "../../pool-ticket-text/pool-ticket-text.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { bodyAnswersBlock } from "../../queue/review/queue-rereview.ts";
import type { Look } from "../../reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { answerableReview } from "../../reviewer-port/reviewer-port.ts";
import { answersSince, loadAnswers, MAX_RESULT_CHARS, sessionAnswersPath } from "../../session-asks/session-answers.ts";
import { bodyDigest } from "../body-digest.ts";
import { bodyOf } from "../review-brief.ts";
import type { AnsweredBy, ReviewedHead } from "../reviewer-start-attempts.types.ts";
import { changedLines, decisionsChangeSince } from "../reviewer-start-attempts/rereview-brief.ts";
import type { AnswerAgainst, EditAgainst } from "./answers-since.types.ts";
import { sayOnce } from "./say-once.ts";

/** The most of a session ask a re-review quotes, so a long one does not push its answer past {@link MAX_RESULT_CHARS}. */
const MAX_ASK_QUOTED = 1000;

/**
 * Whether a look's plan decisions are known: it recorded some, and they were read (a look taken when the plan had none, or could not be read, has nothing to compare).
 * @param recorded the plan decisions a look recorded, as text, empty when it recorded none
 */
const isPlanKnown = (recorded: string): boolean => recorded !== "" && !isPlanUnreadable(recorded);

/** Whether `answer` holds anything a person answered. PURE. */
export const isAnswered = (answer: Pick<AnsweredBy, "decided" | "session">): boolean => answer.decided.length > 0 || answer.session.length > 0;

/** The time a session's answer must follow to answer the ask kept on `look`: when it was kept, or, for a look kept before that was recorded, when the look began; undefined for a look with no kept ask. PURE. */
export const keptAskSince = (look: Look | undefined): number | undefined => (look?.asked === undefined ? undefined : look.askedAt ?? look.at);

/**
 * What a person has answered a review with since the head's last look: the ticket's Decisions, and, for a request for a decision only (posted, or refused by the door and kept, HEY-146), what their session answered, which must be newer than `sessionSince` (by default the review and the look both).
 *
 * @param on the pull request at the head, in the pool `context`
 * @param held the run that holds the pull request, if one does
 * @param against the review `answered`, the head's `look`, the `block` that stands at the head (null when none does, and the review is then a request for a decision), and `sessionSince`, the time of a posted request's answer
 */
export function personAnsweredSince(on: ReviewedHead, held: Entry | undefined, against: AnswerAgainst): Pick<AnsweredBy, "decided" | "session"> {
  const { answered, look, block, sessionSince = Math.max(answered.at, look?.at ?? 0) } = against;
  const sessionFrom = block === null ? sessionSince : keptAskSince(look) ?? sessionSince;
  return {
    decided: decidedSince(on, held, look),
    session: held !== undefined && isAnswerOwed(look, block) ? sessionAnswersSince(on.ctx, held, sessionFrom) : [],
  };
}

/**
 * The lines of the Decisions that answer a review since the head's last look: what a person added, and the automatic answer of the run (HEY-52).
 *
 * @param on the pull request at the head, in the pool
 * @param held the run that holds the pull request, if one does
 * @param look the head's last look
 */
export const decidedSince = (on: ReviewedHead, held: Entry | undefined, look: Look | undefined): ReviewBodyLine[] => {
  const { ctx: context, url, state } = on;
  return [...decisionsChangeSince(decisionsLookOf(context, url, state), held), ...automaticAnswerSince(held, { url, head: state.head, since: look?.at })];
};

/** Whether a person owes an answer over the head whose last look is `look`, and at which the `block` stands, or none does (HEY-146): its `needs a decision` is posted, or the door refused one over the block and the look kept it. PURE. */
export const isAnswerOwed = (look: Look | undefined, block: Review | null): boolean => block === null || look?.asked !== undefined;

/**
 * The lines of the description and of the plan's decisions that changed since the head's last look, as an answer to a review.
 *
 * @param on the pull request at the head, in the pool `context`, whose `state` says what its description reads now
 * @param held the run that holds the pull request, if one does
 * @param against the review `answered` and the head's `look`
 */
export async function editedSince(on: ReviewedHead, held: Entry | undefined, against: EditAgainst): Promise<Pick<AnsweredBy, "changed" | "amended">> {
  const { ctx: context, state } = on;
  const { answered, look } = against;
  return { changed: bodyAnswersBlock(held, answered, bodyChangeSince(look, state)), amended: await planChangeSince(context, look, held) };
}

/**
 * What the person's session answered to an ask of a run after `since` (HEY-100), as replies a re-review quotes: any ticket of its batch may name the ask. An answers file that cannot be read counts as no answer, and is said once.
 *
 * @param context the pool
 * @param held the run that holds the pull request
 * @param since the time the answers must be newer than
 */
export function sessionAnswersSince(context: PoolContext, held: Entry, since: number): ReviewerReply[] {
  const file = sessionAnswersPath(context.settings.stateDir);
  const batch = held.batch === undefined ? [held] : context.store.get().entries.filter((entry) => entry.batch === held.batch);
  const read = attempt(() => answersSince(loadAnswers(file), batch.map((entry) => entry.ticket.key), since));
  if (read.ok) return read.value.map(({ ask, result }) => ({ author: SESSION_AUTHOR, url: "", text: `Asked: ${ask.slice(0, MAX_ASK_QUOTED)}\nAnswered: ${result}`.slice(0, MAX_RESULT_CHARS) }));
  sayOnce(context, `${file}#unread`, `${file} cannot be read (${messageOf(read.error)}), so no answer of the session is counted for a re-review`);
  return [];
}

/**
 * The lines of the plan's decisions that changed since `look` (A11-290): for a pull request a run holds, the decisions its plan records now, against the decisions the head's last start was briefed with. A planner that amends a decision of a stand-off changes them, and the
 * reviewer re-reviews bound by the amendment. Empty when no run holds the pull request, the look does not know the plan's decisions (one written before they were kept, or taken when the plan could not be read or had none), or the plan cannot be read now. A plan that cannot be read now, or records no decision now, is not a plan that was amended: a transient read failure must not summon the reviewer for a block nobody answered.
 * @param context the pool
 * @param look the head's last look, if any
 * @param held the run that holds the pull request, if one does
 */
async function planChangeSince(context: PoolContext, look: Look | undefined, held: Entry | undefined): Promise<ReviewBodyLine[]> {
  const before = look?.plan;
  if (before === undefined || held === undefined || !isPlanKnown(before)) return [];
  const now = await planDecisions(context, held.ticket.key);
  return now === null || isPlanUnreadable(now) ? [] : changedLines(before, now);
}

/** The commit the body of `review` says it is of (`Review of #N at <sha>`), or null. PURE. */
export const namedCommitOf = (review: Review | null): string | null => /Review of #\d+ at [[`]?]?([0-9a-f]{7,40})\b/i.exec(review?.body ?? "")?.[1] ?? null;

/**
 * The look, in the pool `context`, that says which Decisions the review of the head of `state`, the pull request at `url`, was given (HEY-207): the head's own, else, for a head with none, the one of the commit the review's body names, which GitHub may tie to another commit than
 * the board started the reviewer for.
 */
export function decisionsLookOf(context: PoolContext, url: string, state: ReviewState): Look | undefined {
  const { looks } = context.reviewerMemory;
  const own = looks.get(`${url}@${state.head}`);
  const named = namedCommitOf(answerableReview(state.reviews, state.head));
  if (own !== undefined || named === null) return own;
  return [...looks].find(([key]) => key.startsWith(`${url}@${named}`))?.[1];
}

/**
 * The lines of the pull request body that changed since `look`, as the reviewer is told them (A11-235): the old lines that are gone and the new ones, in reading order, with the lines that are blank left out, so a
 * change of spacing is no answer. Empty when the head has no look (the body it was started with is not known), or the body reads as it did.
 * @param look the head's last look, if any
 * @param state the pull request's review state
 */
export function bodyChangeSince(look: Look | undefined, state: ReviewState): ReviewBodyLine[] {
  return look === undefined ? [] : changedLines(look.body, bodyOf(state));
}

/**
 * Whether the pull request body reads differently now, in `state`, from the one the head's last review was started with (HEY-363). A head with no look, whose body is not known, has not changed.
 * @param context the pool
 * @param url the pull request's address
 * @param state what the code host says of it
 */
export function isBodyChangedSinceReview(context: PoolContext, url: string, state: ReviewState): boolean {
  const look = context.reviewerMemory.looks.get(`${url}@${state.head}`);
  return look !== undefined && bodyDigest(look.body) !== bodyDigest(bodyOf(state));
}
