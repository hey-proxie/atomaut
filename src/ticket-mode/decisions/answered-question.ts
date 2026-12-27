/**
 * module: whether a reviewer's `needs a decision` is still a person's to answer (HEY-466) -- PURE
 *
 * ONE FUNCTION FOR THE REVIEWER LOOK AND THE FEEDBACK WATCH: two rules that differ are what let a question be answered in one place and open in the other. Once a person has answered, the question waits for its re-review and calls nobody; it comes back when a new review asks, or when no re-review is live {@link ANSWERED_WAIT_MS} later.
 */
import { startOfLook } from "../reviewer-port/reviewer-memory-file.ts";
import type { Look } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { Question, QuestionFacts, QuestionStanding } from "./answered-question.types.ts";

/** How long an answered question waits for a live re-review before it calls the person again. */
export const ANSWERED_WAIT_MS = 15 * 60_000;

/** Who a re-review is told wrote what the person's session answered (HEY-100). */
export const SESSION_AUTHOR = "the person's session";

/** Whether the start a look is of, with what it told of a re-review (`rereview`), was summoned by a person's answer: a change to the Decisions, or their session's reply. A worker's reply is none. PURE. */
export const isSummonedByPerson = ({ rereview = { replies: [] } }: Look): boolean =>
  (rereview.decisions?.length ?? 0) > 0 || rereview.replies.some(({ author }) => author === SESSION_AUTHOR);

/** Whether the reviewer the `look` is of was started after the `question` was asked. PURE. */
export const isStartedAfter = (look: Look, question: Question): boolean => startOfLook(look) > question.at;

/** Where the question stands, from its `facts`: the `question`, the head's `look`, whether a person's answer is new (`isAnswerNew`), a re-review is live (`isLive`), repeated the question (`isRepeated`) or had its verdict refused (`isRefused`), when the run's last round ended (`finishedAt`), and `now`. PURE. */
export function standingOfQuestion(facts: QuestionFacts): QuestionStanding {
  const { question, look, isAnswerNew, isLive, isRepeated, isRefused } = facts;
  if (isRepeated) return { state: "owed" };
  const summonedAt = look !== undefined && isStartedAfter(look, question) && isSummonedByPerson(look) ? startOfLook(look) : undefined;
  if (isAnswerNew) return standingOfAnswered(facts, summonedAt);
  if (summonedAt === undefined) return { state: isLive ? "quiet" : "owed" };
  return isRefused ? { state: "quiet" } : standingOfAnswered(facts, summonedAt);
}

/** Where an answered question stands: `summonedAt` is when the re-review the answer summoned started, if one did; `look`, `isLive`, `finishedAt` and `now` are the facts'. PURE. */
function standingOfAnswered({ look, isLive, finishedAt = 0, now }: QuestionFacts, summonedAt: number | undefined): QuestionStanding {
  const answeredAt = look?.answeredAt ?? now;
  const waitedFrom = Math.max(answeredAt, summonedAt ?? 0, finishedAt);
  if (isLive || now - waitedFrom < ANSWERED_WAIT_MS) return { state: "awaiting", answeredAt };
  return { state: "late", answeredAt, late: summonedAt === undefined ? "unstarted" : "ended" };
}
