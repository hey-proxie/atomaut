/**
 * The pass that keeps the code host's holds as the queue and the people want them (HEY-305). It calls the host only where they differ from the record, so a steady board makes no calls; a refused call is said and made again on the next pass.
 *
 * @module
 */
import type { PersonHold } from "../../holds/person-hold.types.ts";
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { tellHeld } from "../held-pulls/held.ts";
import { fallBehind } from "../held-pulls/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { joinRunning } from "../pool-settle/pool-reads.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { loadAnswers, sessionAnswersPath } from "../session-asks/session-answers.ts";
import type { AnswersFile } from "../session-asks/session-answers.types.ts";
import { askAtHead, withAsks } from "./ask.ts";
import type { AskHold } from "./ask.types.ts";
import { holdChanges, isTooSoonToHold } from "./decide.ts";
import type { HoldChanges, Holds } from "./decide.types.ts";
import { recordHoldEnd } from "./ends.ts";
import { recordPurposeEnded, takeInHeldPulls } from "./on-purpose.ts";
import type { Watched } from "./person.types.ts";
import { readPersonHold } from "./person-read.ts";
import type { PersonHoldRead } from "./person-read.types.ts";
import { hasLabelsDue, labelReasons } from "./reason-labels.ts";
import type { MergeReads } from "./reason-labels.types.ts";
import { didTellIfMergedSentBack } from "./review-told.ts";
import { amendHolds, recordedHolds, without } from "./store.ts";
import type { Ask, AskRead, HoldingContext } from "./sweep.types.ts";

const HOLD: Ask = { on: true, what: "held from the merge queue" };
const RELEASE: Ask = { on: false, what: "released" };

/** What {@link recordedPersonOf} answers when no person's hold is on record. */
const NOBODY = JSON.stringify(null);

const SWEEPING = new WeakMap<object, Promise<void>>();

/** The passes of reason labels under way (HEY-694), apart from {@link SWEEPING}: no hold waits for a label. */
const LABELLING = new WeakMap<object, Promise<void>>();

/** The pull requests the code host has said are merged, by pool context, for the life of the process: a merge is not undone. */
const MERGED = new WeakMap<object, Set<string>>();

/** Record the pull request at `url`, read at `head`, against the ask that holds it on `context`: a push since the ask was answered ends that reason, and the code host follows at once. */
export async function reconcileAskHold(context: PoolContext, url: string, head: string): Promise<void> {
  if (context.codeHost.holdFromQueue === undefined) return;
  const held = recordedHolds(context.settings.stateDir);
  const answers = readAnswers(context.settings.stateDir);
  if (answers === null || held?.[url]?.ask === undefined) return;
  const ask = withAsks(held, context.store.get(), answers)[url]?.ask;
  if (ask === undefined || recordHead(context, url, { ask, head }) === null) await sweepAfterRunning(context);
}

/** {@link sweepMergeHolds} of `context` after any sweep already under way, which was worked out before what the caller has just recorded. */
export async function sweepAfterRunning(context: PoolContext): Promise<void> {
  await SWEEPING.get(context);
  await sweepMergeHolds(context);
}

/** Place and lift what the queue of `context` and its people ask, and start labelling why each one is held (not waited for), or null when there is nothing to do, so a quiet pass takes no turn of the event loop. */
export function sweepMergeHolds(context: PoolContext): Promise<void> | null {
  if (!canHold(context)) return null;
  takeInHeldPulls(context);
  const held = recordedHolds(context.settings.stateDir);
  const answers = readAnswers(context.settings.stateDir);
  if (held === null || answers === null) return leftBehind(context.settings.stateDir);
  const changes = dueChanges(context, held, answers);
  const count = changes.place.length + changes.lift.length + changes.forget.length + changes.claim.length + changes.asks.length;
  if (count > 0) return joinRunning(SWEEPING, context, () => applyThenTell(context, changes, answers));
  return passQuietly(context, held);
}

/** What a pass with no hold to change does on `context`, by what is `held`: the record and the comments of it, and the reason labels that are due. */
function passQuietly(context: PoolContext, held: Holds): null {
  tellHeld(context);
  if (hasLabelsDue(context, held, mergeReadsOf(context))) startLabelling(context);
  return null;
}

/** Start {@link labelReasons} of `context` unless a pass of them is under way. Nothing that waits for a hold waits for it. */
function startLabelling(context: PoolContext): void {
  void joinRunning(LABELLING, context, () => labelReasons(context, mergeReadsOf(context)));
}

/** The pass of reason labels under way on `context`, if any. */
export const labellingOf = (context: PoolContext): Promise<void> | undefined => LABELLING.get(context);

/** What `context` knows and can read of merged pull requests. */
const mergeReadsOf = (context: PoolContext): MergeReads => ({
  isKnownMerged: (url) => MERGED.get(context)?.has(url) === true || context.store.get().entries.some((entry) => entry.pullStates?.[url] === "merged"),
  hasMerged: (url) => hasMerged(context, url),
});

/** Say that what is held on the board at `stateDirectory` was not worked out this pass (HEY-679). */
function leftBehind(stateDirectory: string): null {
  fallBehind(stateDirectory);
  return null;
}

/** {@link applyLogged} of the `changes` worked out from `answers` on `context`, then the record and the comments of what is held (HEY-679) and the reason labels, neither of which the pass waits for. */
async function applyThenTell(context: HoldingContext, changes: HoldChanges, answers: AnswersFile): Promise<void> {
  await applyLogged(context, changes, answers);
  tellHeld(context);
  startLabelling(context);
}

/** What {@link holdChanges} finds to change on `context`, by what is `held` and the session's `answers`, that is to be done now: nothing on a pull request known to have merged, and no hold {@link isTooSoonToHold}. */
function dueChanges(context: PoolContext, held: Holds, answers: AnswersFile): HoldChanges {
  const wanted = holdChanges(context.store.get(), held, answers);
  const asked = withAsks(held, context.store.get(), answers);
  const isOpen = (url: string): boolean => MERGED.get(context)?.has(url) !== true;
  const isDue = ({ url, key }: Watched): boolean => isOpen(url) && !isTooSoonToHold(context.store.get(), { url, key, hold: asked[url], now: context.now() });
  return { ...wanted, place: wanted.place.filter(isDue), asks: wanted.asks.filter(isOpen) };
}

/** Whether the code host of `context` can hold a pull request from its merge queue. */
const canHold = (context: PoolContext): context is HoldingContext => hasFeatures(context.codeHost, "holdFromQueue");

/** The session's answers of the board at `stateDirectory`, or null, said on the log, when they cannot be read: then no hold is placed or lifted. */
function readAnswers(stateDirectory: string): AnswersFile | null {
  const read = attempt(() => loadAnswers(sessionAnswersPath(stateDirectory)));
  if (read.ok) return read.value;
  log(`the session's answers, ${sessionAnswersPath(stateDirectory)}, could not be read, so no hold was placed or lifted: ${messageOf(read.error)}`);
  return null;
}

/** Write on the record of `context` what the `ask` holding `url` is once it is read at `head`, and answer it: null once a push has ended it. */
function recordHead(context: PoolContext, url: string, { ask, head }: AskRead): AskHold | null {
  const hold = recordedHolds(context.settings.stateDir)?.[url];
  const isRunning = context.store.get().entries.some((entry) => entry.ticket.key === hold?.key && entry.phase === "running");
  const next = askAtHead(ask, head, { isRunning });
  if (JSON.stringify(next) !== JSON.stringify(hold?.ask)) amendHolds(context.settings.stateDir, (holds) => withAsk(holds, url, next));
  if (next === null) log(`${url}: it was pushed after its run's ask was answered, so the ask holds it from the merge queue no more`);
  return next;
}

/** `holds` with the `ask` of the record of `url` replaced, or taken off when null. */
function withAsk(holds: Holds, url: string, ask: AskHold | null): Holds {
  if (holds[url] === undefined) return holds;
  return { ...holds, [url]: ask === null ? withoutKeys(holds[url], "ask") : { ...holds[url], ask } };
}

/**
 * {@link apply}, and a change the record cannot take said in the log: the pass goes on, and the next one tries again.
 * @param context the board's pool context
 * @param changes what the pass changes
 * @param answers the session's answers, as the changes were worked out from them
 */
async function applyLogged(context: HoldingContext, changes: HoldChanges, answers: AnswersFile): Promise<void> {
  const written = await attemptAsync(() => apply(context, changes, answers));
  if (!written.ok) log(`the record of held pull requests could not be written: ${messageOf(written.error)}`);
}

/**
 * Make the changes (`place`, `lift`, `forget`, `claim`, and `asks` as the session's `answers` leave them) through `context`, writing the record after each one, a refused hold included.
 * @param context the board's pool context
 * @param changes what the pass changes
 * @param answers the session's answers
 */
async function apply(context: HoldingContext, changes: HoldChanges, answers: AnswersFile): Promise<void> {
  const { place, lift, forget, claim, asks } = changes;
  if (asks.length > 0) amendHolds(context.settings.stateDir, (holds) => asksRecorded(holds, withAsks(holds, context.store.get(), answers), asks));
  if (forget.length + claim.length > 0) {
    amendHolds(context.settings.stateDir, (holds) => withoutHolds(holds, forget, claim));
  }
  for (const each of place) await placed(context, each);
  for (const url of lift) await lifted(context, url);
}

/** `holds` with the records of `urls` as `asked` has them. */
const asksRecorded = (holds: Holds, asked: Holds, urls: readonly string[]): Holds => {
  let next = holds;
  for (const url of urls) if (asked[url] !== undefined) next = { ...next, [url]: asked[url] };
  return next;
};

/** `holds` without the holds of `forget`, and without the person's hold of each of `claim`, which stays a round's. PURE. */
function withoutHolds(holds: Holds, forget: readonly string[], claim: readonly string[]): Holds {
  let next = holds;
  for (const url of forget) next = without(next, url);
  for (const url of claim) next = { ...next, [url]: withoutKeys(next[url], "forPerson") };
  return next;
}

/** Place the hold on `url` for the ticket `key` through `context`, and record whether the host took it. A merged pull request gets none (HEY-365). */
async function placed(context: HoldingContext, { url, key }: Watched): Promise<void> {
  if (await hasMerged(context, url)) return forgetMerged(context, url);
  if (await canHaveLetGo(context, url)) return lifted(context, url);
  const why = await refusalOfAsk(context, url, HOLD);
  const refusal = why === null ? {} : { refused: true as const, why };
  amendHolds(context.settings.stateDir, (holds) => ({ ...holds, [url]: { ...(holds[url] !== undefined && withoutKeys(holds[url], "refused", "why")), key, since: context.now(), ...refusal } }));
  if (why === null) log(`${key}: ${url} is held from the merge queue`);
}

/** Drop the record of `context` on the merged pull request at `url`, telling a person first when a review's hold did not take. */
async function forgetMerged(context: PoolContext, url: string): Promise<void> {
  const hold = recordedHolds(context.settings.stateDir)?.[url];
  if (hold?.review !== undefined && !(await didTellIfMergedSentBack(context, url))) return;
  if (hold?.onPurpose !== undefined) recordPurposeEnded(context, { key: hold.key, url });
  amendHolds(context.settings.stateDir, (holds) => without(holds, url));
}

/**
 * Whether the code host of `context` says now that the pull request at `url` has merged; a merge is remembered in {@link MERGED}. The queue's own record can be behind it, as for a round that does not carry its pull requests' states. A state that cannot be read is not a merge,
 * since a missed hold can merge work that is about to change and a needless one is lifted later.
 */
async function hasMerged(context: PoolContext, url: string): Promise<boolean> {
  context.codeHost.refreshPull?.(url);
  const read = await attemptAsync(() => context.codeHost.readPullState(url));
  if (!read.ok) {
    readMissed(context, { key: `held-state ${url}`, service: "github", words: `the state of ${url} could not be read (${messageOf(read.error).split("\n", 1)[0]}), so it is held as if open`, undone: "held pull requests are taken as open" });
    return false;
  }
  readAnswered(context, `held-state ${url}`);
  if (read.value !== "MERGED") return false;
  MERGED.set(context, (MERGED.get(context) ?? new Set()).add(url));
  return true;
}

/**
 * Whether the hold on `url` was a person's alone and the person, asked through `context`, no longer holds it, or cannot be asked: holding it again would take out of the queue what they have just put in.
 */
async function canHaveLetGo(context: PoolContext, url: string): Promise<boolean> {
  const hold = recordedHolds(context.settings.stateDir)?.[url];
  if (hold?.forPerson !== true || isHeldBeyondRounds(context, url)) return false;
  context.codeHost.refreshPull?.(url);
  const read = await readPersonHold(context, url);
  return read === "unread" || (read !== "untold" && (read.state !== "open" || read.hold === null));
}

/**
 * Lift the hold on `url` through `context`, unless a person holds the pull request now: that is read here, at the last moment, so a person who drafted it while a round ran keeps it held. One that cannot be read is left held, and asked again.
 */
async function lifted(context: HoldingContext, url: string): Promise<void> {
  const before = recordedPersonOf(context, url);
  context.codeHost.refreshPull?.(url);
  const read = await readPersonHold(context, url);
  if ((read === "unread") || isKeepingItsLabel(context, url, read)) return;
  const hold = read === "untold" || read.state !== "open" ? null : read.hold;
  if (hold === null) {await released(context, url, before);}
  else {leftToPerson(context, url, hold);}
}

/** Whether `disarm`, a review or an ask recorded a hold on `url`, by the record of `context`, while the host was asked: then an open pull request, as `read` has it, keeps its label (HEY-368). */
const isKeepingItsLabel = (context: PoolContext, url: string, read: Exclude<PersonHoldRead, "unread">): boolean =>
  isHeldBeyondRounds(context, url) && (read === "untold" || read.state === "open");

/** Whether the record of `context` has a hold on `url` that no round ends: `disarm`'s, a purpose's, a review's or an ask's. */
function isHeldBeyondRounds(context: PoolContext, url: string): boolean {
  const hold = recordedHolds(context.settings.stateDir)?.[url];
  return hold?.byHand !== undefined || hold?.onPurpose !== undefined || hold?.review !== undefined || hold?.ask !== undefined;
}

/** The person's hold `context` has on record for `url`, as text to compare. */
const recordedPersonOf = (context: PoolContext, url: string): string => JSON.stringify(recordedHolds(context.settings.stateDir)?.[url]?.person ?? null);

/** Record that the hold on `url` is now the person's `hold` alone, through `context`. */
function leftToPerson(context: PoolContext, url: string, hold: PersonHold): void {
  amendHolds(context.settings.stateDir, (holds) => ({ ...holds, [url]: { ...holds[url], person: hold, forPerson: true } }));
}

/** Take the hold on `url` off the code host of `context`, and off the record once the host has. A person's hold recorded since `before` was read, while the host was asked, keeps the record, and the label is put back on the next pass. */
async function released(context: HoldingContext, url: string, before: string): Promise<void> {
  const key = recordedHolds(context.settings.stateDir)?.[url]?.key;
  if ((await refusalOfAsk(context, url, RELEASE)) !== null) return;
  await recordHoldEnd(context.settings.stateDir, { url, at: context.now() });
  log(`${key}: the hold on ${url} is lifted`);
  const since = recordedPersonOf(context, url);
  const isHeldMeanwhile = isHeldBeyondRounds(context, url) && MERGED.get(context)?.has(url) !== true;
  const isHeldAnew = isHeldMeanwhile || (since !== NOBODY && since !== before);
  amendHolds(context.settings.stateDir, (holds) => (isHeldAnew ? { ...holds, [url]: { ...holds[url], refused: true, forPerson: true } } : without(holds, url)));
}

/** Why the code host of `context` did not do the `ask` for the pull request at `url`, or null once it has. A refusal is said on the log. */
async function refusalOfAsk(context: HoldingContext, url: string, ask: Ask): Promise<string | null> {
  const refusal = await answerOf(context, url, ask);
  if (refusal !== null) log(`${url} could not be ${ask.what}: ${refusal}`);
  return refusal;
}

/** What the code host of `context` answers the `ask` for the pull request at `url`, which says whether it is to be `on`: null once it is so, else why not. */
async function answerOf(context: HoldingContext, url: string, { on }: Ask): Promise<string | null> {
  try {
    return (await context.codeHost.holdFromQueue(url, on)) ? null : "it is not so on the read back";
  } catch (error) {
    return messageOf(error);
  }
}
