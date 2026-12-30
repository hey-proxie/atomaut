// @ts-check
/** The rerun after a worker's "not mine": reads the round's replies once, then reruns the red checks. */
import { overrunAt } from "../../overrun/overrun-step.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { hasSaidUnrelated } from "../../pr-state-machine/failure-words.ts";
import { checkStep } from "../../pr-state-machine/red-check-transitions.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { checksToAnswer } from "../held-pull-update.ts";
import type { HeadedWatch, PullAnswer } from "../pool-checks.types.ts";
import { readChecksNotOutside } from "./red-logs.ts";
import { finish, perform,UNANSWERED } from "./step-answer.ts";
import type { RepliesRound } from "./unrelated-reply.types.ts";
import { repliesMark } from "./watch-look.ts";

/**
 * THE RERUN AFTER A "NOT MINE" (A11-300). A round for the code's red checks ended with the head where it was, and the worker's reply on the pull request says the failure is not its change's: the red checks that are not red elsewhere
 * are read, and {@link checkStep} reruns them once, rather than leaving the pull request red and unreviewed. A head on which a check ran too long has had its one rerun, whatever the reply says (HEY-278).
 * @param watch the pool's context, the run, the open pull request with what the board read of it, the record the board holds for it at its head, and the checks that fail where the run's files are not
 */
export async function answerUnrelatedReply(watch: HeadedWatch): Promise<PullAnswer> {
  const { ctx: context, entry, pull, head, known, foreign } = watch;
  const { url, read } = pull;
  if (overrunAt(known, head) !== undefined) return UNANSWERED;
  const mark = repliesMark(pull, known);
  if (!(await areRepliesSayingUnrelated(context, entry, { url, mark }))) return UNANSWERED;
  const reds = await foreign(entry, url);
  const checks = await readChecksNotOutside(context, checksToAnswer(read), reds);
  if (checks === null) return unreadReply(context, mark);
  const step = checkStep(known, { on: "unrelated-reply", head, checks, failedAt: read.failedAt, now: context.now() });
  return finish({ entry, url, outside: [], step: await perform({ ctx: context, entry, known, step, failedAt: read.failedAt }) });
}

/** Leaves the head unanswered with the reply at it not yet read, so the next watch reads both again. It takes the round's `mark` off `context`. */
function unreadReply(context: PoolContext, mark: string): PullAnswer {
  context.repliesRead.delete(mark);
  return UNANSWERED;
}

/**
 * Whether the worker's replies at the end of a round say the failure is not its change's (A11-300). A round's replies are read once: afresh, since a reply the worker posted just before it ended must not be missed for good (A11-365).
 * The replies that count are the board's own login's and, on a host that declares one, the workers' App's ({@link replyingAccounts}).
 * False when no reply says so, they could not be read, they were read already, or the round's start is unknown, without which there is no telling which replies are the round's.
 * @param context the pool's context: the code host, the board's own login and the replies read
 * @param entry the run of the pull request
 * @param round the round whose replies are read
 * @param round.url the pull request's address
 * @param round.mark what marks this round's replies as read
 */
async function areRepliesSayingUnrelated(context: PoolContext, entry: Entry, { url, mark }: RepliesRound): Promise<boolean> {
  if (typeof context.codeHost.readReplies !== "function") return false;
  const self = context.ownLogin.value;
  if (self === null || entry.startedAt === undefined || context.repliesRead.has(mark)) return false;
  context.codeHost.refreshPull?.(url);
  const replies = await context.codeHost.readReplies(url, { since: entry.startedAt, authors: await replyingAccounts(self) });
  if (replies === null) return false;
  context.repliesRead.add(mark);
  return replies.some(({ text }) => hasSaidUnrelated(text));
}

/**
 * The accounts a worker may reply as: the board's own (`self`), and the workers' App where the host's roles are separate Apps (HEY-256). A host with no role Apps declares none, so the board's own login is the whole answer.
 * @param self the board's own login
 */
export async function replyingAccounts(self: string): Promise<string[]> {
  const trust = await reviewTrustOrNull();
  const workers = trust?.workersAppLogin() ?? null;
  return workers === null ? [self] : [self, workers];
}

/**
 * The review-trust module, or null when it cannot be loaded. `review-trust.ts` is imported only here, not at the top: on a host with no readable
 * declaration, or one with no `primary`, it throws as it loads, which would stop such a board from starting.
 */
async function reviewTrustOrNull() {
  try {
    return await import("../../../review/review-trust.ts");
  } catch {
    return null;
  }
}
