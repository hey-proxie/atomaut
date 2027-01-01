// @ts-check
/**
 * Judge a removal from the merge queue, and put the pull request back when the change did not cause it: GitHub could not start its jobs (HEY-545), the queue's time ran out, or the default branch had the failure too (HEY-679). `causes.ts` and `unstarted.ts` decide; every path that answers a removal asks here, so there is one count.
 *
 * ONE ASK PER REMOVAL: once for a head for unstarted jobs, and at most twice for a head in all. The ask is kept BEFORE it is made and taken back only when it is refused: a crash between the two can lose a return, and never makes a second.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { isUnreadable } from "../../lib/unreadable.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { QueueFailure } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { isTimedOut } from "../pr-state-machine/merge-queue-removals/removal-reading.ts";
import { armBotRefusal, draftRefusal, holdRefusal } from "./asks.ts";
import { failedJobsOf, isSpent, putBackOf, spentWords, wasAskedForUnstarted } from "./causes.ts";
import type { Change, EntryInput, Judged, Judgement, Kept, NotReturned, QueueReturn, ReadRun, ReturnAsk, ReturnOutcome, RunRead, Unclaim } from "./queue-returns.types.ts";
import { changeQueueReturn, loadQueueReturns } from "./store.ts";
import { returnBlockedBy, unstartedCauseOf } from "./unstarted.ts";

/** How long an unread run, and a refused ask, wait before they are tried again. */
export const RETURN_RETRY_MS = 15 * 60_000;

/** How often an entry that is still looked at is written again, so that it is not dropped for age. */
const SEEN_EVERY_MS = 24 * 60 * 60_000;

/**
 * What is kept of the removal `judged`: from the record when it was judged before, else from the run `readRun` gives, and kept. A removal is read once; an unread one again after {@link RETURN_RETRY_MS}.
 * @param context the board
 * @param judged the pull request (`url`), its `head` and the `removal`
 * @param readRun reads the run behind the removal, null when the host cannot say
 */
export async function judgeRemoval(context: PoolContext, judged: Judged, readRun: ReadRun): Promise<Judgement> {
  const kept = await keptReturn(context, judged.url, judged.head);
  if (isUnreadable(kept)) return {};
  if (isJudged(kept.entry, judged.removal.at, context.now())) return { entry: kept.entry };
  const read = isTimedOut(judged.removal) ? undefined : { failure: await readRun() };
  const now = context.now();
  const entry = await keep(context, judged.url, (current) => entryOf(judged, read, { kept: current?.head === judged.head ? current : undefined, now }));
  return { ...(entry !== undefined && { entry }), ...(read !== undefined && { read }) };
}

/** Whether `kept` already says what the removal at `at` was: judged, and not an unread run that is due again at `now`. PURE. */
function isJudged(kept: QueueReturn | undefined, at: number, now: number): boolean {
  if (kept?.at !== at) return false;
  return kept.unread !== true || now < (kept.retryAt ?? 0);
}

/** The entry for a `removal` at `head`, by the `read` of its run at `now` (none for one whose time ran out), with the put-backs of the head that `kept` holds. PURE. */
function entryOf({ head, removal }: Judged, read: RunRead | undefined, { kept, now }: EntryInput): QueueReturn {
  const verdict = read === undefined ? { timedOut: true as const } : verdictOf(read.failure, now);
  return { head, at: removal.at, ...verdict, ...(kept !== undefined && carried(kept)) };
}

/** What a newer removal of the same head keeps of `kept`: its put-backs and the removals the default branch caused. PURE. */
function carried(kept: QueueReturn): Partial<QueueReturn> {
  const { returned, excused } = kept;
  const putBack = putBackOf(kept);
  return { ...(returned !== undefined && { returned }), ...(putBack.length > 0 && { putBack }), ...(wasAskedForUnstarted(kept) && { unstartedAsked: true }), ...(excused !== undefined && { excused }) };
}

/** What the run `failure` says of its removal; one that could not be read is asked again from {@link RETURN_RETRY_MS} after `now`. */
function verdictOf(failure: QueueFailure | null, now: number): Pick<QueueReturn, "real" | "unread" | "unstarted" | "failed" | "retryAt"> {
  if (failure === null) return { unread: true, retryAt: now + RETURN_RETRY_MS };
  const unstarted = unstartedCauseOf(failure);
  if (unstarted !== null) return { unstarted };
  const failed = failedJobsOf(failure);
  return { real: true, ...(failed !== undefined && { failed }) };
}

/**
 * What is kept of the pull request at `url` at `head`, noted as looked at once a day. Unreadable when the record cannot be read, which is said: nothing is put back while it cannot be.
 * @param context the board
 */
export async function keptReturn(context: PoolContext, url: string, head: string): Promise<Kept> {
  const read = await attemptAsync(() => loadQueueReturns(context.settings.stateDir));
  if (!read.ok) {
    log(`the board's record of the merge queue's removals cannot be read, so ${url} is not put back (${messageOf(read.error)})`);
    return { unreadable: messageOf(read.error) };
  }
  const entry = read.value[url];
  if (entry?.head !== head) return {};
  if (context.now() - (entry.seen ?? entry.at) > SEEN_EVERY_MS) await keep(context, url, (current) => current);
  return { entry };
}

/** Make `change` to the entry of the pull request at `url` on `context`, on what is kept as it is written: another path may have claimed the put-back since it was read. Undefined, said, when it cannot be written. */
export async function keep(context: PoolContext, url: string, change: Change["change"]): Promise<QueueReturn | undefined> {
  const written = await attemptAsync(() => changeQueueReturn(context.settings.stateDir, url, { change, now: context.now() }));
  if (written.ok) return written.value;
  sayUnwritten(url, written.error);
  return undefined;
}

const sayUnwritten = (url: string, error: unknown): void => log(`the board's record of the merge queue's removals cannot be written, so ${url} is not put back (${messageOf(error)})`);

/**
 * Put the pull request of `ask`, removed for something its change did not cause, back in the queue: once for the removal, within its head's put-backs, when nothing stops it. Its log line says the cause, and that the arm bot was asked, or why not; it is said when that changes.
 * @param ask the pull request, what is kept of it, why the removal is spared, and the start of its log line
 */
export async function returnToQueue(ask: ReturnAsk): Promise<ReturnOutcome> {
  const { read, entry, spared: { words } } = ask;
  if (read.queue?.queued === true || read.armed === true) return { kind: "queued", words };
  if (entry.returned?.after === entry.at) return { kind: "asked", words, at: entry.returned.at };
  if (isSpent(entry)) return alreadyReturned(ask);
  const refused = whyWaiting(ask);
  if (refused !== null) return { kind: "waiting", words, why: refused };
  const why = await refusalOf(ask);
  return why === null ? askIfOwed(ask) : notReturned(ask, { why });
}

/** Why the last ask was refused, as `entry` keeps it, while it is not yet due again on `context`'s clock; else null. PURE. */
const whyWaiting = ({ context, entry }: ReturnAsk): string | null => (entry.why !== undefined && context.now() < (entry.retryAt ?? 0) ? entry.why : null);

/** Why the pull request at `url`, as `read`, is not to be asked for: what bars it (`barred`), what the cause it is `spared` for still waits for, a standing rule, a draft, or a hold, which is read fresh through `context`; else null. */
async function refusalOf({ context, url, read, spared, barred }: ReturnAsk): Promise<string | null> {
  const standing = [barred, spared.wait, returnBlockedBy(read, context.codeHost)].find((why) => typeof why === "string");
  return standing ?? await draftRefusal(context, url) ?? await holdRefusal(context, url);
}

/** Ask for the pull request of `ask`, unless it stopped being the board's to answer while the holds were read. */
async function askIfOwed(ask: ReturnAsk): Promise<ReturnOutcome> {
  if (ask.isStillOwed?.() === false) return { kind: "waiting", words: ask.spared.words, why: "it is no longer the board's to answer" };
  return askArmBot(ask);
}

/** The outcome of `ask` for a removal of a head that has had its put-backs, said once. */
async function alreadyReturned(ask: ReturnAsk): Promise<ReturnOutcome> {
  const { context, url, entry, spared: { words } } = ask;
  const why = spentWords(entry);
  const outcome: ReturnOutcome = { kind: "again", words, why };
  if (entry.why === why) return outcome;
  if (await keep(context, url, (current = entry) => ({ ...current, why })) !== undefined) say(ask, `${words}; ${why}`);
  return outcome;
}

/** Keep why the pull request of `ask` was not put back (`refused`), saying it when it changed. `claimedAt` is its own claim of the put-back, which is taken back; another path's stands. */
async function notReturned(ask: ReturnAsk, { claimedAt, ...refused }: NotReturned): Promise<ReturnOutcome> {
  const { context, url, entry, spared: { words } } = ask;
  const written = await keep(context, url, (base = entry) => unclaimed(base, { entry, claimedAt, refused }));
  if (written !== undefined && entry.why !== refused.why) say(ask, `${words}; not queued again: ${refused.why}`);
  return { kind: "waiting", words, why: refused.why };
}

/** `base` without the claim made at `claimedAt` for the removal of `entry`, and with why it was `refused`; undefined when another path's claim of that removal stands. PURE. */
function unclaimed(base: QueueReturn, { entry, claimedAt, refused }: Unclaim): QueueReturn | undefined {
  const isClaimed = base.returned?.after === entry.at;
  if (isClaimed && base.returned?.at !== claimedAt) return undefined;
  if (!isClaimed) return { ...withoutKeys(base, "why", "retryAt"), ...refused };
  const rest = withoutKeys(base, "why", "retryAt", "returned", "putBack", "unstartedAsked");
  const putBack = putBackOf(base).filter((at) => at !== entry.at);
  return { ...rest, ...(putBack.length > 0 && { putBack }), ...(wasAskedForUnstarted(entry) && { unstartedAsked: true }), ...refused };
}

/** Claim the removal's put-back for `ask`, then ask the arm bot, and say what came of it. */
async function askArmBot(ask: ReturnAsk): Promise<ReturnOutcome> {
  const { words } = ask.spared;
  const at = ask.context.now();
  const claimed = await attemptAsync(() => claim(ask, at));
  if (!claimed.ok) sayUnwritten(ask.url, claimed.error);
  if (!claimed.ok || claimed.value === undefined) return { kind: "waiting", words, why: "what was put back cannot be kept, or another look is asking" };
  const refusal = await armBotRefusal(ask.context, ask.url);
  if (refusal !== null) return notReturned(ask, { why: `the arm bot could not be asked (${refusal})`, retryAt: at + RETURN_RETRY_MS, claimedAt: at });
  say(ask, `${words}; the arm bot was asked to queue it again`);
  return { kind: "asked", words, at };
}

/** Keep the ask of `entry` for the pull request at `url` on `context`, made at `at`, before it is made; nothing is kept, and undefined answered, when another path already asked for this removal or spent the head's put-backs. */
function claim({ context, url, entry }: ReturnAsk, at: number): Promise<QueueReturn | undefined> {
  const change = (kept: QueueReturn | undefined) => {
    const base = kept?.head === entry.head ? kept : entry;
    if (base.returned?.after === entry.at || isSpent(base)) return undefined;
    const unstarted = entry.unstarted === undefined ? {} : { unstartedAsked: true as const };
    return { ...withoutKeys(entry, "why", "retryAt"), ...unstarted, returned: { at, after: entry.at }, putBack: [...putBackOf(base), entry.at] };
  };
  return changeQueueReturn(context.settings.stateDir, url, { change, now: at });
}

/** Say `what` of the pull request at `url` in the board's log, after `lead` and the head of its `entry`. */
function say({ lead, url, entry }: ReturnAsk, what: string): void {
  log(`${lead} ${pullLabel(url)} at ${entry.head.slice(0, 8)}: ${what}`);
}
