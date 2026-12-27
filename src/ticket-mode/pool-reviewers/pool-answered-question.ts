/**
 * module: the standing `needs a decision` of a head, judged from what the pool knows now (HEY-466): `standingOfQuestion` with its facts read from the pool, and the head's look keeping when a person's answer was first seen.
 */
import { isStartedAfter, standingOfQuestion } from "../decisions/answered-question.ts";
import { heldBy, wasRefusedSince } from "../pool/standoff/pool-standoff.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { decisionsChangeSince, rememberReviewers } from "./reviewer-start-attempts.ts";
import { sessionAnswersSince } from "./rereview-starts.ts";
import { keptAskAnswer } from "./unposted-verdicts.ts";
import { isRepeatSince } from "./pool-rereview-unposted.ts";
import { startOfLook } from "../reviewer-port/reviewer-memory-file.ts";
import { openPulls, type ViewEntry } from "../board-view/view-types-and-filters.ts";
import type { PullRead } from "../board-view/pull-review-state.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Question, QuestionStanding } from "../decisions/answered-question.types.ts";
import type { AnsweredQuestionAt, LookedQuestion, JudgedLook } from "./pool-answered-question.types.ts";

/**
 * The pool's reads with what a person owes on each open pull request of `entry` judged now: a read made before the answer still carries the question. `context` is the pool.
 */
export function judgedReads(context: PoolContext, entry: ViewEntry): PoolContext["pullReads"] {
  const reads = new Map(context.pullReads);
  for (const { url } of openPulls(entry)) {
    const judged = judgedRead(context, url);
    if (judged !== undefined) reads.set(url, judged);
  }
  return reads;
}

/** The pool's read of the pull request at `url`, in `context`, with its question judged now, or undefined when the read has none. */
function judgedRead(context: PoolContext, url: string): PullRead | undefined {
  const read = context.pullReads.get(url);
  const standing = standingOfRead(context, url);
  if (standing === undefined || read?.question === undefined) return undefined;
  const rest = withoutKeys(read, "decision", "late");
  return { ...rest, ...owedPartOf(read.question, standing) };
}

/** Whether an open pull request of `entry` has a question that waits for its re-review, under which a stale block calls nobody. `context` is the pool. */
export const isAwaitingAnsweredRereview = (context: PoolContext, entry: ViewEntry): boolean =>
  openPulls(entry).some(({ url }) => standingOfRead(context, url)?.state === "awaiting");

/** The part of a pull request's read that says what a person owes on the `question`, which stands as `standing` says: the decision, unless it waits for its re-review. */
export function owedPartOf(question: Question, standing: QuestionStanding): Pick<PullRead, "decision" | "late"> {
  if (standing.state === "owed") return { decision: question.text };
  return standing.state === "late" ? { decision: question.text, late: standing.late } : {};
}

/** Where the question the pool `context` read of the pull request at `url` stands now, or undefined when the read has none. */
function standingOfRead(context: PoolContext, url: string): QuestionStanding | undefined {
  const read = context.pullReads.get(url);
  if (read?.question === undefined) return undefined;
  const isLive = read.reviewing && context.reviewerRereviewed.has(`${url}@${read.head}`);
  return judgeQuestion(context, { url, head: read.head, question: read.question, isLive });
}

/**
 * Where the question of `asked` stands now, at its head of its pull request, with `isLive` saying a re-review of that head is under way. `context` is the pool.
 */
export function judgeQuestion(context: PoolContext, asked: AnsweredQuestionAt): QuestionStanding {
  const key = `${asked.url}@${asked.head}`;
  const look = context.reviewerMemory.looks.get(key);
  const standing = standingFrom(context, { ...asked, look });
  if (look !== undefined) keepAnsweredAt(context, { key, look, standing });
  return standing;
}

/** Where the question of `looked` stands, from the facts the pool `context` holds of it. */
function standingFrom(context: PoolContext, looked: LookedQuestion): QuestionStanding {
  const { url, head, question, isLive, look } = looked;
  const isStartedSince = look !== undefined && isStartedAfter(look, question);
  const isRepeated = isStartedSince && isRepeatSince(context, { url, head, since: look.at });
  return standingOfQuestion({
    question, look, isLive, isRepeated,
    isAnswerNew: isAnswerNew(context, looked),
    isRefused: !isRepeated && isStartedSince && context.reviewer !== undefined && wasRefusedSince(context.reviewer, { pr: url, head }, startOfLook(look)),
    finishedAt: heldBy(context, url)?.finishedAt,
    now: context.now(),
  });
}

/** Whether a person has answered the `question` of the pull request at `url` since the head's `look`, in the pool `context`: the ticket's Decisions, or their session's answer (for a verdict the door would not post, as `keptAskAnswer` reads it). */
function isAnswerNew(context: PoolContext, { url, question, look }: LookedQuestion): boolean {
  if (look?.asked === question.text) {
    const { decided, session } = keptAskAnswer(context, url, look);
    return decided.length > 0 || session.length > 0;
  }
  const held = heldBy(context, url);
  if (decisionsChangeSince(look, held).length > 0) return true;
  if (look === undefined || held === undefined) return false;
  return sessionAnswersSince(context, held, Math.max(question.at, look.at)).length > 0;
}

/** Writes on the `look` of the head `key`, in the pool `context`, when its answer was first seen as `standing` says, and takes it off once the answer is gone. */
function keepAnsweredAt(context: PoolContext, { key, look, standing }: JudgedLook): void {
  const answeredAt = "answeredAt" in standing ? standing.answeredAt : undefined;
  if (look.answeredAt === answeredAt) return;
  const rest = withoutKeys(look, "answeredAt");
  context.reviewerMemory.looks.set(key, answeredAt === undefined ? rest : { ...rest, answeredAt });
  rememberReviewers(context);
}
