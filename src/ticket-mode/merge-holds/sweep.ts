/**
 * The pass that keeps the code host's holds as the queue and the people want them (HEY-305). It calls the host only where they differ from the record, so a steady board makes no calls; a refused call is said and made again on the next pass.
 *
 * @module
 */
import { withoutKeys } from "../../lib/without-keys.ts";
import type { PersonHold } from "../../holds/person-hold.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { joinRunning } from "../pool-settle/pool-reads.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { holdChanges } from "./decide.ts";
import type { HoldChanges, Holds } from "./decide.types.ts";
import { readPersonHold } from "./person-read.ts";
import type { PersonHoldRead } from "./person-read.types.ts";
import type { Ask } from "./sweep.types.ts";
import type { Watched } from "./person.types.ts";
import { didTellIfMergedSentBack } from "./review-told.ts";
import { amendHolds, recordedHolds, without } from "./store.ts";

const HOLD: Ask = { on: true, what: "held from the merge queue" };
const RELEASE: Ask = { on: false, what: "released" };

/** What {@link recordedPersonOf} answers when no person's hold is on record. */
const NOBODY = JSON.stringify(null);

const SWEEPING = new WeakMap<object, Promise<void>>();

/** The pull requests the code host has said are merged, by pool context, for the life of the process: a merge is not undone. */
const MERGED = new WeakMap<object, Set<string>>();

/** {@link sweepMergeHolds} of `context` after any sweep already under way, which was worked out before what the caller has just recorded. */
export async function sweepAfterRunning(context: PoolContext): Promise<void> {
  await SWEEPING.get(context);
  await sweepMergeHolds(context);
}

/** Place and lift what the queue of `context` and its people ask, or null when there is nothing to do, so a quiet pass takes no turn of the event loop. */
export function sweepMergeHolds(context: PoolContext): Promise<void> | null {
  if (context.codeHost.holdFromQueue === undefined) return null;
  const held = recordedHolds(context.settings.stateDir);
  if (held === null) return null;
  const wanted = holdChanges(context.store.get(), held);
  const changes = { ...wanted, place: wanted.place.filter(({ url }) => MERGED.get(context)?.has(url) !== true) };
  const count = changes.place.length + changes.lift.length + changes.forget.length + changes.claim.length;
  return count === 0 ? null : joinRunning(SWEEPING, context, () => applyLogged(context, changes));
}

/**
 * {@link apply}, and a change the record cannot take said in the log: the pass goes on, and the next one tries again.
 * @param context the board's pool context
 * @param changes what the pass changes
 */
async function applyLogged(context: PoolContext, changes: HoldChanges): Promise<void> {
  const written = await attemptAsync(() => apply(context, changes));
  if (!written.ok) log(`the record of held pull requests could not be written: ${messageOf(written.error)}`);
}

/**
 * Make the changes (`place`, `lift`, `forget`, `claim`) through `context`, writing the record after each one, a refused hold included.
 * @param context the board's pool context
 * @param changes what the pass changes
 */
async function apply(context: PoolContext, changes: HoldChanges): Promise<void> {
  const { place, lift, forget, claim } = changes;
  if (forget.length + claim.length > 0) {
    amendHolds(context.settings.stateDir, (holds) => withoutHolds(holds, forget, claim));
  }
  for (const each of place) await placed(context, each);
  for (const url of lift) await lifted(context, url);
}

/** `holds` without the holds of `forget`, and without the person's hold of each of `claim`, which stays a round's. PURE. */
function withoutHolds(holds: Holds, forget: readonly string[], claim: readonly string[]): Holds {
  let next = holds;
  for (const url of forget) next = without(next, url);
  for (const url of claim) next = { ...next, [url]: withoutKeys(next[url], "forPerson") };
  return next;
}

/** Place the hold on `url` for the ticket `key` through `context`, and record whether the host took it. A merged pull request gets none (HEY-365). */
async function placed(context: PoolContext, { url, key }: Watched): Promise<void> {
  if (await hasMerged(context, url)) return forgetMerged(context, url);
  if (await canHaveLetGo(context, url)) return lifted(context, url);
  const why = await refusalOfAsk(context, url, HOLD);
  const refusal = why === null ? {} : { refused: true as const, why };
  amendHolds(context.settings.stateDir, (holds) => ({ ...holds, [url]: { ...(holds[url] === undefined ? {} : withoutKeys(holds[url], "refused", "why")), key, since: context.now(), ...refusal } }));
  if (why === null) log(`${key}: ${url} is held from the merge queue`);
}

/** Drop the record of `context` on the merged pull request at `url`, telling a person first when a review's hold did not take. */
async function forgetMerged(context: PoolContext, url: string): Promise<void> {
  if (recordedHolds(context.settings.stateDir)?.[url]?.review !== undefined && !(await didTellIfMergedSentBack(context, url))) return;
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
    log(`the state of ${url} could not be read (${messageOf(read.error).split("\n", 1)[0]}), so it is held as if open`);
    return false;
  }
  if (read.value !== "MERGED") return false;
  MERGED.set(context, (MERGED.get(context) ?? new Set()).add(url));
  return true;
}

/**
 * Whether the hold on `url` was a person's alone and the person, asked through `context`, no longer holds it, or cannot be asked: holding it again would take out of the queue what they have just put in.
 */
async function canHaveLetGo(context: PoolContext, url: string): Promise<boolean> {
  const hold = recordedHolds(context.settings.stateDir)?.[url];
  if (hold?.forPerson !== true || hold.byHand !== undefined || hold.review !== undefined) return false;
  context.codeHost.refreshPull?.(url);
  const read = await readPersonHold(context, url);
  return read === "unread" || (read !== "untold" && (read.state !== "open" || read.hold === null));
}

/**
 * Lift the hold on `url` through `context`, unless a person holds the pull request now: that is read here, at the last moment, so a person who drafted it while a round ran keeps it held. One that cannot be read is left held, and asked again.
 */
async function lifted(context: PoolContext, url: string): Promise<void> {
  const before = recordedPersonOf(context, url);
  context.codeHost.refreshPull?.(url);
  const read = await readPersonHold(context, url);
  if ((read === "unread") || isKeepingItsLabel(context, url, read)) return;
  const hold = read === "untold" || read.state !== "open" ? null : read.hold;
  if (hold === null) {await released(context, url, before);}
  else {leftToPerson(context, url, hold);}
}

/** Whether `disarm` or a review recorded a hold on `url`, by the record of `context`, while the host was asked: then an open pull request, as `read` has it, keeps its label (HEY-368). */
const isKeepingItsLabel = (context: PoolContext, url: string, read: Exclude<PersonHoldRead, "unread">): boolean =>
  isHeldBeyondRounds(context, url) && (read === "untold" || read.state === "open");

/** Whether the record of `context` has a hold on `url` that no round ends: `disarm`'s or a review's. */
function isHeldBeyondRounds(context: PoolContext, url: string): boolean {
  const hold = recordedHolds(context.settings.stateDir)?.[url];
  return hold?.byHand !== undefined || hold?.review !== undefined;
}

/** The person's hold `context` has on record for `url`, as text to compare. */
const recordedPersonOf = (context: PoolContext, url: string): string => JSON.stringify(recordedHolds(context.settings.stateDir)?.[url]?.person ?? null);

/** Record that the hold on `url` is now the person's `hold` alone, through `context`. */
function leftToPerson(context: PoolContext, url: string, hold: PersonHold): void {
  amendHolds(context.settings.stateDir, (holds) => ({ ...holds, [url]: { ...holds[url], person: hold, forPerson: true } }));
}

/** Take the hold on `url` off the code host of `context`, and off the record once the host has. A person's hold recorded since `before` was read, while the host was asked, keeps the record, and the label is put back on the next pass. */
async function released(context: PoolContext, url: string, before: string): Promise<void> {
  const key = recordedHolds(context.settings.stateDir)?.[url]?.key;
  if ((await refusalOfAsk(context, url, RELEASE)) !== null) return;
  log(`${key}: the hold on ${url} is lifted`);
  const since = recordedPersonOf(context, url);
  const isHeldMeanwhile = isHeldBeyondRounds(context, url) && MERGED.get(context)?.has(url) !== true;
  const isHeldAnew = isHeldMeanwhile || (since !== NOBODY && since !== before);
  amendHolds(context.settings.stateDir, (holds) => (isHeldAnew ? { ...holds, [url]: { ...holds[url], refused: true, forPerson: true } } : without(holds, url)));
}

/** Why the code host of `context` did not do the `ask` for the pull request at `url`, or null once it has. A refusal is said on the log. */
async function refusalOfAsk(context: PoolContext, url: string, ask: Ask): Promise<string | null> {
  const refusal = await answerOf(context, url, ask);
  if (refusal !== null) log(`${url} could not be ${ask.what}: ${refusal}`);
  return refusal;
}

/** What the code host of `context` answers the `ask` for the pull request at `url`, which says whether it is to be `on`: null once it is so, else why not. */
async function answerOf(context: PoolContext, url: string, { on }: Ask): Promise<string | null> {
  try {
    return (await context.codeHost.holdFromQueue!(url, on)) ? null : "it is not so on the read back";
  } catch (error) {
    return messageOf(error);
  }
}
