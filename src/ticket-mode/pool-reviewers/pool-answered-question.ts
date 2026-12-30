/**
 * module: the standing `needs a decision` of a head, judged from what the pool knows now (HEY-466): `standingOfQuestion` with its facts read from the pool, and the head's look keeping when a person's answer was first seen.
 */
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { PullRead } from "../board-view/pull-reviews/pull-review-state.types.ts";
import { openPulls, type ViewEntry } from "../board-view/view-types-and-filters.ts";
import { isStartedAfter, standingOfQuestion } from "../decisions/answered-question.ts";
import type { Question, QuestionStanding } from "../decisions/answered-question.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { wasRefusedSince } from "../pool/standoff/pool-standoff.ts";
import { heldBy } from "../pool/standoff/pool-standoff/rereview-record.ts";
import { startOfLook } from "../reviewer-port/reviewer-memory-file.ts";
import type { AnsweredQuestionAt, JudgedLook, LookedQuestion } from "./pool-answered-question.types.ts";
import { isRepeatSince } from "./pool-rereview-unposted.ts";
import { sessionAnswersSince } from "./rereview-starts/answers-since.ts";
import { rememberReviewers } from "./reviewer-start-attempts/memory-file.ts";
import { decisionsChangeSince } from "./reviewer-start-attempts/rereview-brief.ts";

/**
 * The pool's reads with what a person owes on each open pull request of `entry` judged now: a read made before the answer still carries the question. `context` is the pool.
 */
export async function judgedReads(context: PoolContext, entry: ViewEntry): Promise<PoolContext["pullReads"]> {
  const judged = new Map<string, PullRead>();
  for (const { url } of openPulls(entry)) {
    const read = await judgedRead(context, url);
    if (read !== undefined) judged.set(url, read);
  }
  return new Map([...context.pullReads, ...judged]);
}

/** The pool's read of the pull request at `url`, in `context`, with its question judged now, or undefined when the read has none, or was replaced while its checkout was read: the standing is of the question before. */
async function judgedRead(context: PoolContext, url: string): Promise<PullRead | undefined> {
  const read = context.pullReads.get(url);
  const standing = await standingOfRead(context, url);
  if (standing === undefined || read?.question === undefined || context.pullReads.get(url) !== read) return undefined;
  const rest = withoutKeys(read, "decision", "late");
  return { ...rest, ...owedPartOf(read.question, standing) };
}

/** Whether an open pull request of `entry` has a question that waits for its re-review, under which a stale block calls nobody. `context` is the pool. */
export async function isAwaitingAnsweredRereview(context: PoolContext, entry: ViewEntry): Promise<boolean> {
  for (const { url } of openPulls(entry)) {
    const standing = await standingOfRead(context, url);
    if (standing?.state === "awaiting") return true;
  }
  return false;
}

/** The part of a pull request's read that says what a person owes on the `question`, which stands as `standing` says: the decision, unless it waits for its re-review. */
export function owedPartOf(question: Question, standing: QuestionStanding): Pick<PullRead, "decision" | "late"> {
  if (standing.state === "owed") return { decision: question.text };
  return standing.state === "late" ? { decision: question.text, late: standing.late } : {};
}

/** Where the question the pool `context` read of the pull request at `url` stands now, or undefined when the read has none. */
async function standingOfRead(context: PoolContext, url: string): Promise<QuestionStanding | undefined> {
  const read = context.pullReads.get(url);
  if (read?.question === undefined) return undefined;
  const isLive = read.reviewing && context.reviewerRereviewed.has(`${url}@${read.head}`);
  return judgeQuestion(context, { url, head: read.head, question: read.question, isLive });
}

/**
 * Where the question of `asked` stands now, at its head of its pull request, with `isLive` saying a re-review of that head is under way. `context` is the pool. The look is taken again for the write, and a look of another start, made while the checkout was read, is not written on.
 */
export async function judgeQuestion(context: PoolContext, asked: AnsweredQuestionAt): Promise<QuestionStanding> {
  const key = `${asked.url}@${asked.head}`;
  const judged = context.reviewerMemory.looks.get(key);
  const standing = await standingFrom(context, { ...asked, look: judged });
  const look = context.reviewerMemory.looks.get(key);
  if (look !== undefined && look.at === judged?.at) keepAnsweredAt(context, { key, look, standing });
  return standing;
}

/** Where the question of `looked` stands, from the facts the pool `context` holds of it. */
async function standingFrom(context: PoolContext, looked: LookedQuestion): Promise<QuestionStanding> {
  const { url, head, question, isLive, look } = looked;
  const isStartedSince = look !== undefined && isStartedAfter(look, question);
  const isRepeated = isStartedSince && isRepeatSince(context, { url, head, since: look.at });
  const isRefused = !isRepeated && isStartedSince && context.reviewer !== undefined && await wasRefusedSince(context.reviewer, { pr: url, head }, startOfLook(look));
  return standingOfQuestion({
    question, look, isLive, isRepeated, isRefused,
    isAnswerNew: isAnswerNew(context, looked),
    finishedAt: heldBy(context, url)?.finishedAt,
    now: context.now(),
  });
}

/** Whether a person has answered the `question` of the pull request at `url` since it was asked, in the pool `context`: the Decisions differ from those of the head's `look`, or their session has answered. */
function isAnswerNew(context: PoolContext, { url, question, look }: LookedQuestion): boolean {
  const held = heldBy(context, url);
  if (decisionsChangeSince(look, held).length > 0) return true;
  if (look === undefined || held === undefined) return false;
  return sessionAnswersSince(context, held, question.at).length > 0;
}

/** Writes on the `look` of the head `key`, in the pool `context`, when its answer was first seen as `standing` says, and takes it off once the answer is gone. */
function keepAnsweredAt(context: PoolContext, { key, look, standing }: JudgedLook): void {
  const answeredAt = "answeredAt" in standing ? standing.answeredAt : undefined;
  if (look.answeredAt === answeredAt) return;
  const rest = withoutKeys(look, "answeredAt");
  context.reviewerMemory.looks.set(key, answeredAt === undefined ? rest : { ...rest, answeredAt });
  rememberReviewers(context);
}
