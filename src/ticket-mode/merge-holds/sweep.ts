/**
 * The pass that keeps the code host's holds as the queue and the people want them (HEY-305). It calls the host only where they differ from the record, so a steady board makes no calls; a refused call is said and made again on the next pass.
 *
 * @module
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import type { PersonHold } from "../../holds/person-hold.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { joinRunning } from "../pool-settle/pool-reads.ts";
import { holdChanges, type HoldChanges } from "./decide.ts";
import { readPersonHold, type PersonHoldRead } from "./person-read.ts";
import { tellIfMergedSentBack } from "./review-told.ts";
import { amendHolds, recordedHolds, without } from "./store.ts";

/** One of the two things the code host is asked of a hold: whether it is to be `on`, and `what` a refusal says could not be done. */
type Ask = Readonly<{ on: boolean; what: string }>;

const HOLD: Ask = { on: true, what: "held from the merge queue" };
const RELEASE: Ask = { on: false, what: "released" };

/** What {@link recordedPersonOf} answers when no person's hold is on record. */
const NOBODY = JSON.stringify(null);

const SWEEPING = new WeakMap<object, Promise<void>>();

/** The pull requests the code host has said are merged, by pool context, for the life of the process: a merge is not undone. */
const MERGED = new WeakMap<object, Set<string>>();

/** {@link sweepMergeHolds} of `ctx` after any sweep already under way, which was worked out before what the caller has just recorded. */
export async function sweepAfterRunning(ctx: PoolContext): Promise<void> {
  await SWEEPING.get(ctx);
  await sweepMergeHolds(ctx);
}

/** Place and lift what the queue of `ctx` and its people ask, or null when there is nothing to do, so a quiet pass takes no turn of the event loop. */
export function sweepMergeHolds(ctx: PoolContext): Promise<void> | null {
  if (ctx.codeHost.holdFromQueue === undefined) return null;
  const held = recordedHolds(ctx.settings.stateDir);
  if (held === null) return null;
  const wanted = holdChanges(ctx.store.get(), held);
  const changes = { ...wanted, place: wanted.place.filter(({ url }) => MERGED.get(ctx)?.has(url) !== true) };
  const count = changes.place.length + changes.lift.length + changes.forget.length + changes.claim.length;
  return count === 0 ? null : joinRunning(SWEEPING, ctx, () => apply(ctx, changes).catch((err: unknown) => log(`the record of held pull requests could not be written: ${messageOf(err)}`)));
}

/** Make the changes (`place`, `lift`, `forget`, `claim`) through `ctx`, writing the record after each one, a refused hold included. */
async function apply(ctx: PoolContext, { place, lift, forget, claim }: HoldChanges): Promise<void> {
  if (forget.length + claim.length > 0) {
    amendHolds(ctx.settings.stateDir, (holds) => claim.reduce((all, url) => ({ ...all, [url]: withoutKeys(all[url], "forPerson") }), forget.reduce(without, holds)));
  }
  for (const each of place) await placed(ctx, each);
  for (const url of lift) await lifted(ctx, url);
}

/** Place the hold on `url` for the ticket `key` through `ctx`, and record whether the host took it. A merged pull request gets none (HEY-365). */
async function placed(ctx: PoolContext, { url, key }: { url: string; key: string }): Promise<void> {
  if (await hasMerged(ctx, url)) return forgetMerged(ctx, url);
  if (await mayHaveLetGo(ctx, url)) return lifted(ctx, url);
  const why = await refusalOfAsk(ctx, url, HOLD);
  const refusal = why === null ? {} : { refused: true as const, why };
  amendHolds(ctx.settings.stateDir, (holds) => ({ ...holds, [url]: { ...(holds[url] === undefined ? {} : withoutKeys(holds[url], "refused", "why")), key, since: ctx.now(), ...refusal } }));
  if (why === null) log(`${key}: ${url} is held from the merge queue`);
}

/** Drop the record of `ctx` on the merged pull request at `url`, telling a person first when a review's hold did not take. */
async function forgetMerged(ctx: PoolContext, url: string): Promise<void> {
  if (recordedHolds(ctx.settings.stateDir)?.[url]?.review !== undefined && !(await tellIfMergedSentBack(ctx, url))) return;
  amendHolds(ctx.settings.stateDir, (holds) => without(holds, url));
}

/**
 * Whether the code host of `ctx` says now that the pull request at `url` has merged; a merge is remembered in {@link MERGED}. The queue's own record can be behind it, as for a round that does not carry its pull requests' states. A state that cannot be read is not a merge,
 * since a missed hold can merge work that is about to change and a needless one is lifted later.
 */
async function hasMerged(ctx: PoolContext, url: string): Promise<boolean> {
  ctx.codeHost.refreshPull?.(url);
  const read = await attemptAsync(() => ctx.codeHost.readPullState(url));
  if (!read.ok) {
    log(`the state of ${url} could not be read (${messageOf(read.error).split("\n")[0]}), so it is held as if open`);
    return false;
  }
  if (read.value !== "MERGED") return false;
  MERGED.set(ctx, (MERGED.get(ctx) ?? new Set()).add(url));
  return true;
}

/**
 * Whether the hold on `url` was a person's alone and the person, asked through `ctx`, no longer holds it, or cannot be asked: holding it again would take out of the queue what they have just put in.
 */
async function mayHaveLetGo(ctx: PoolContext, url: string): Promise<boolean> {
  const hold = recordedHolds(ctx.settings.stateDir)?.[url];
  if (hold?.forPerson !== true || hold.byHand !== undefined || hold.review !== undefined) return false;
  ctx.codeHost.refreshPull?.(url);
  const read = await readPersonHold(ctx, url);
  return read === "unread" || (read !== "untold" && (read.state !== "open" || read.hold === null));
}

/**
 * Lift the hold on `url` through `ctx`, unless a person holds the pull request now: that is read here, at the last moment, so a person who drafted it while a round ran keeps it held. One that cannot be read is left held, and asked again.
 */
async function lifted(ctx: PoolContext, url: string): Promise<void> {
  const before = recordedPersonOf(ctx, url);
  ctx.codeHost.refreshPull?.(url);
  const read = await readPersonHold(ctx, url);
  if (read === "unread") return;
  if (keepsItsLabel(ctx, url, read)) return;
  const hold = read === "untold" || read.state !== "open" ? null : read.hold;
  if (hold !== null) leftToPerson(ctx, url, hold);
  else await released(ctx, url, before);
}

/** Whether `disarm` or a review recorded a hold on `url`, by the record of `ctx`, while the host was asked: then an open pull request, as `read` has it, keeps its label (HEY-368). */
const keepsItsLabel = (ctx: PoolContext, url: string, read: Exclude<PersonHoldRead, "unread">): boolean =>
  isHeldBeyondRounds(ctx, url) && (read === "untold" || read.state === "open");

/** Whether the record of `ctx` has a hold on `url` that no round ends: `disarm`'s or a review's. */
function isHeldBeyondRounds(ctx: PoolContext, url: string): boolean {
  const hold = recordedHolds(ctx.settings.stateDir)?.[url];
  return hold?.byHand !== undefined || hold?.review !== undefined;
}

/** The person's hold `ctx` has on record for `url`, as text to compare. */
const recordedPersonOf = (ctx: PoolContext, url: string): string => JSON.stringify(recordedHolds(ctx.settings.stateDir)?.[url]?.person ?? null);

/** Record that the hold on `url` is now the person's `hold` alone, through `ctx`. */
function leftToPerson(ctx: PoolContext, url: string, hold: PersonHold): void {
  amendHolds(ctx.settings.stateDir, (holds) => ({ ...holds, [url]: { ...holds[url], person: hold, forPerson: true } }));
}

/** Take the hold on `url` off the code host of `ctx`, and off the record once the host has. A person's hold recorded since `before` was read, while the host was asked, keeps the record, and the label is put back on the next pass. */
async function released(ctx: PoolContext, url: string, before: string): Promise<void> {
  const key = recordedHolds(ctx.settings.stateDir)?.[url]?.key;
  if ((await refusalOfAsk(ctx, url, RELEASE)) !== null) return;
  log(`${key}: the hold on ${url} is lifted`);
  const since = recordedPersonOf(ctx, url);
  const isHeldMeanwhile = isHeldBeyondRounds(ctx, url) && MERGED.get(ctx)?.has(url) !== true;
  const isHeldAnew = isHeldMeanwhile || (since !== NOBODY && since !== before);
  amendHolds(ctx.settings.stateDir, (holds) => (isHeldAnew ? { ...holds, [url]: { ...holds[url], refused: true, forPerson: true } } : without(holds, url)));
}

/** Why the code host of `ctx` did not do the `ask` for the pull request at `url`, or null once it has. A refusal is said on the log. */
async function refusalOfAsk(ctx: PoolContext, url: string, ask: Ask): Promise<string | null> {
  const refusal = await answerOf(ctx, url, ask);
  if (refusal !== null) log(`${url} could not be ${ask.what}: ${refusal}`);
  return refusal;
}

/** What the code host of `ctx` answers the `ask` for the pull request at `url`, which says whether it is to be `on`: null once it is so, else why not. */
async function answerOf(ctx: PoolContext, url: string, { on }: Ask): Promise<string | null> {
  try {
    return (await ctx.codeHost.holdFromQueue!(url, on)) ? null : "it is not so on the read back";
  } catch (err) {
    return messageOf(err);
  }
}
