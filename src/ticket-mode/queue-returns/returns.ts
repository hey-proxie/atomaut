// @ts-check
/**
 * Judge a removal from the merge queue, and put the pull request back once for a head when GitHub could not start its jobs (HEY-545). `unstarted.ts` decides; every path that answers a removal asks here, so there is one count.
 *
 * ONE ASK PER HEAD. The ask is kept BEFORE it is made and taken back only when it is refused: a crash between the two can lose a return, and never makes a second.
 */
import type { QueueFailure } from "../../plugins/contracts/code-host.ts";
import { attempt } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { armBotRefusal, holdRefusal } from "./asks.ts";
import type { Judged, Judgement, QueueReturn, ReturnAsk, ReturnOutcome } from "./queue-returns.types.ts";
import { keepQueueReturn, loadQueueReturns } from "./store.ts";
import { againWords, returnBlockedBy, unstartedCauseOf, unstartedWords } from "./unstarted.ts";

/** How long an unread run, and a refused ask, wait before they are tried again. */
export const RETURN_RETRY_MS = 15 * 60_000;

/** How often an entry that is still looked at is written again, so that it is not dropped for age. */
const SEEN_EVERY_MS = 24 * 60 * 60_000;

/** What is kept of the pull request at `url` at `head`, noted as looked at once a day, or undefined when nothing is, and null when the record cannot be read, which is said: nothing is put back while it cannot be. */
export function keptReturn(context: PoolContext, url: string, head: string): QueueReturn | null | undefined {
  const read = attempt(() => loadQueueReturns(context.settings.stateDir)[url]);
  if (!read.ok) {
    log(`the board's record of the merge queue's removals cannot be read, so ${url} is not put back for jobs GitHub could not start (${messageOf(read.error)})`);
    return null;
  }
  if (read.value?.head !== head) return undefined;
  const { seen = read.value.at } = read.value;
  if (context.now() - seen > SEEN_EVERY_MS) isKept(context, url, read.value);
  return read.value;
}

/** Write `entry` for the pull request at `url`; false, said, when it cannot be written. */
function isKept(context: PoolContext, url: string, entry: QueueReturn): boolean {
  const written = attempt(() => keepQueueReturn(context.settings.stateDir, url, { entry, now: context.now() }));
  if (!written.ok) log(`the board's record of the merge queue's removals cannot be written, so ${url} is not put back for jobs GitHub could not start (${messageOf(written.error)})`);
  return written.ok;
}

/**
 * What is kept of the removal `judged`: from the record when it was judged before, else from the run `read` gives, and kept. A removal is read once; an unread one again after {@link RETURN_RETRY_MS}.
 * @param context the board
 * @param judged the pull request, its head and the removal
 * @param read reads the run behind the removal, null when the host cannot say
 */
export async function judgeRemoval(context: PoolContext, { url, head, removal }: Judged, read: () => Promise<QueueFailure | null>): Promise<Judgement<QueueFailure>> {
  const kept = keptReturn(context, url, head);
  if (kept === null) return { entry: null, failure: undefined };
  if (kept !== undefined && kept.at === removal.at && !(kept.unread === true && context.now() >= (kept.retryAt ?? 0))) return { entry: kept, failure: undefined };
  const failure = await read();
  const returned = kept?.returned === undefined ? {} : { returned: kept.returned };
  const entry: QueueReturn = { head, at: removal.at, ...verdictOf(failure, context.now()), ...returned };
  return { entry: isKept(context, url, entry) ? entry : null, failure };
}

/** What the run `failure` says of its removal; one that could not be read is asked again from {@link RETURN_RETRY_MS} after `now`. */
function verdictOf(failure: QueueFailure | null, now: number): Pick<QueueReturn, "real" | "unread" | "unstarted" | "retryAt"> {
  if (failure === null) return { unread: true, retryAt: now + RETURN_RETRY_MS };
  const unstarted = unstartedCauseOf(failure);
  return unstarted === null ? { real: true } : { unstarted };
}

/**
 * Put the pull request of `ask`, removed for jobs GitHub could not start, back in the queue: once for its head, when nothing stops it. Its log line says the cause, the run, and that the arm bot was asked, or why not; it is said when that changes.
 * @param ask the pull request, what is kept of it, and the start of its log line
 */
export async function returnToQueue(ask: ReturnAsk): Promise<ReturnOutcome> {
  const { context, read, entry } = ask;
  const words = unstartedWords(entry.unstarted!);
  if (read.queue?.queued === true || read.armed === true) return { kind: "queued", words };
  if (entry.returned !== undefined) return alreadyReturned(ask, words);
  if (entry.why !== undefined && context.now() < (entry.retryAt ?? 0)) return { kind: "waiting", words, why: entry.why };
  const why = ask.barred ?? returnBlockedBy(read, context.codeHost.requestStackMerge !== undefined) ?? await holdRefusal(context, ask.url);
  if (why !== null) return notReturned(ask, words, { why });
  if (ask.isStillOwed?.() === false) return { kind: "waiting", words, why: "it is no longer the board's to answer" };
  return askArmBot(ask, words);
}

/** The outcome for a head already put back: the removal it was put back after, or a later one, which is said once. */
function alreadyReturned(ask: ReturnAsk, words: string): ReturnOutcome {
  const { entry } = ask;
  if (entry.returned!.after === entry.at) return { kind: "asked", words, at: entry.returned!.at };
  if (entry.why === undefined && isKept(ask.context, ask.url, { ...entry, why: againWords(words) })) say(ask, againWords(words));
  return { kind: "again", words };
}

/** Keep why the pull request of `ask` was not put back, saying it when it changed. */
function notReturned(ask: ReturnAsk, words: string, { why, retryAt }: Readonly<{ why: string; retryAt?: number }>): ReturnOutcome {
  const rest = withoutKeys(ask.entry, "returned", "why", "retryAt");
  const isWritten = isKept(ask.context, ask.url, { ...rest, why, ...(retryAt === undefined ? {} : { retryAt }) });
  if (isWritten && ask.entry.why !== why) say(ask, `${words}; not queued again: ${why}`);
  return { kind: "waiting", words, why };
}

/** Ask the arm bot, with the ask kept before it is made. Another path may have asked while the holds were read, so the record is read again first. */
async function askArmBot(ask: ReturnAsk, words: string): Promise<ReturnOutcome> {
  const { context, url, entry } = ask;
  const current = keptReturn(context, url, entry.head);
  if (current === null) return { kind: "waiting", words, why: "the record of what was put back cannot be read" };
  if (current?.returned !== undefined) return { kind: "asked", words, at: current.returned.at };
  const at = context.now();
  const asking: QueueReturn = { ...withoutKeys(entry, "why", "retryAt"), returned: { at, after: entry.at } };
  if (!isKept(context, url, asking)) return { kind: "waiting", words, why: "what was put back cannot be kept" };
  const refusal = await armBotRefusal(context, url);
  if (refusal !== null) return notReturned(ask, words, { why: `the arm bot could not be asked (${refusal})`, retryAt: at + RETURN_RETRY_MS });
  say(ask, `${words}; the arm bot was asked to queue it again`);
  return { kind: "asked", words, at };
}

/** Say `what` of the pull request of `ask` in the board's log. */
function say({ lead, url, entry }: ReturnAsk, what: string): void {
  log(`${lead} ${pullLabel(url)} at ${entry.head.slice(0, 8)}: ${what}`);
}
