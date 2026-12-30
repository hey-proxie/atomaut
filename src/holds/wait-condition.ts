// @ts-check
/**
 * Relative imports only, like red-pr.ts, because work-gate.ts imports this file before any build. It shares the field list `WAIT_FIELDS` (`../wait-condition/wait-fields.ts`) with waiting-condition.ts and nothing else.
 */

import { NEEDS_CHAIRMAN_LABEL } from "../project/project-vocabulary.ts";
import { conditionHolds } from "../wait-condition/condition-holds.ts";
import { declaredWaitsOf, isItemWait } from "../wait-condition/declared-waits.ts";
import { fieldsToRemove, PARKED_LABEL, setterOf, WAIT_FIELDS, waitFieldsOf } from "../wait-condition/wait-fields.ts";
import type { Wait } from "../wait-condition/waiting-for-parsing.types.ts";
import type { BareWait, HoldLift, ItemsAtClock, LiftableHolds, LiftClock, StaleWait, StaleWaitsInput, WaitFacts, WaitField, WaitItem } from "./wait-condition.types.ts";
import { notBeforeDate } from "./waiting-condition.ts";
export { parseWaits } from "../wait-condition/waiting-for-parsing.ts";
export type { ManualWait, NpmWait, ReadableWait, TagWait, UnreadableWait, Wait } from "../wait-condition/waiting-for-parsing.types.ts";
export type { WaitFacts } from "./wait-condition.types.ts";

/** How long a `manual` hold, or a hold with no condition at all, is excused: a freeze of this length went unseen until a human found it. */
export const MANUAL_WAIT_HOURS = 4;
/**
 * How long a wait whose condition has become true may stand before `ceo` is told: 15 ticks of the 2-minute work tick, so the setter has its chance to act first.
 * A judgment, not a measured value.
 */
export const STALE_WAIT_GRACE_MINUTES = 30;

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

/**
 * EVERY WAIT WHOSE CONDITION IS NOW TRUE WHILE THE WAIT STANDS. "Stands" is a wait FIELD still on the item: a `Waiting-for:` line
 * on an item nothing holds is a leftover and stops nothing. An unknown condition is never stale.
 * @param input the items, the facts they are read against, and the time
 * @param input.items the items whose waits are read
 * @param input.facts the WaitFacts the gate read
 * @param input.now the time the waits are read at, epoch ms
 * @returns the waits whose condition is true while they stand
 */
export function staleWaits({ items, facts, now }: StaleWaitsInput): StaleWait[] {
  return items.flatMap((item) => {
    if (waitFieldsOf(item, now).length === 0) return [];
    return declaredWaitsOf(item).waits.flatMap((wait) => {
      if (wait.state === "manual" || wait.state === "unreadable" || conditionHolds(wait, facts) !== true) return [];
      const resolvedAt = resolvedAtOf(item, wait, facts);
      return { item, wait, setter: setterOf(item), remove: fieldsToRemove(item, wait, now), resolvedAt };
    });
  });
}

/**
 * WHEN A TRUE CONDITION BECAME TRUE, as far as anything dated it. A release fact carries no date of its own (the dist-tags say WHICH version, not since when), so it is
 * dated by the item's last update, the same bound a label condition uses: the item changed no EARLIER than the wait was written, so the grace it earns is never too short.
 * @param item the item the wait stands on
 * @param wait the wait whose condition is true
 * @param facts the WaitFacts the gate read
 * @returns the time the condition became true, in epoch ms, or null when nothing dated it
 */
function resolvedAtOf(item: WaitItem, wait: Wait, facts: WaitFacts): number | null {
  if (!isItemWait(wait)) return item.updatedAt;
  const fact = facts.items[wait.key];
  return wait.state === "labelled" || wait.state === "unlabelled" ? fact.changedAt : fact.resolvedAt;
}

/**
 * @param kind the wait field's kind, as `WAIT_FIELDS` names it
 * @returns whether the wait field is one somebody must remove (`selfClears: false`)
 */
const isNeedingRemoval = (kind: string): boolean => WAIT_FIELDS.find((w) => w.kind === kind)?.selfClears === false;

/**
 * THE STALE WAITS THE GATE ENDS ITSELF, AND THE ONES IT LEAVES TO A SESSION. A stale wait is lifted by the gate only when removing the
 * `hold:*` label(s) IS the whole remedy, which is when ALL of these hold: the item is a PULL REQUEST of the first repository or of one the project
 * DECLARES (`pr-hold.ts` releases it, aimed at the repository by key); EVERY `Waiting-for:` it declares is `merged` or `closed` and true (one still open, a label condition, or a
 * line the gate could not read keeps the hold, because the hold may be waiting for that one); and the only wait fields that need removing are
 * `hold:*` (an `answer:*` label's removal IS the answer, and `blocked` has no referent, so an item carrying either stays with a session whole).
 * @param stale the list of StaleWait
 * @param now the time the waits are read at, epoch ms
 * @param [declared] the repository keys the project declares besides the first; none by default, so a keyed item is not lifted unless the caller says it is declared
 */
export function liftableHolds(stale: StaleWait[], now: number, declared: ReadonlySet<string> = new Set()): LiftableHolds {
  const byItem: Map<WaitItem, StaleWait[]> = new Map();
  for (const entry of stale) byItem.set(entry.item, [...(byItem.get(entry.item) ?? []), entry]);
  const lifts: HoldLift[] = [];
  for (const [item, group] of byItem) {
    const holders = gateLiftHolders(item, group, { now, declared });
    if (holders.length > 0) lifts.push({ item, holders, stale: group });
  }
  const lifted = new Set(lifts.map((lift) => lift.item));
  return { lifts, remaining: stale.filter((entry) => !lifted.has(entry.item)) };
}

/**
 * @param item the pull request the stale waits belong to
 * @param group the stale waits of that item
 * @param io the time and the repository keys the project declares
 * @param io.now the time the waits are read at, epoch ms
 * @param io.declared the repository keys the project declares besides the first
 * @returns the sessions to release, empty when the gate must not lift this item
 */
function gateLiftHolders(item: WaitItem, group: StaleWait[], { now, declared }: LiftClock): string[] {
  const isNotLiftable = item.kind !== "pr" || (item.repoKey !== undefined && !declared.has(item.repoKey));
  if (isNotLiftable) return [];
  const isEveryWaitResolved = declaredWaitsOf(item).waits.length === group.length && group.every((s) => s.wait.state === "merged" || s.wait.state === "closed");
  const fields = waitFieldsOf(item, now).filter((f) => isNeedingRemoval(f.kind));
  if (!isEveryWaitResolved || fields.some((f) => f.kind !== "hold:*")) return [];
  return fields.flatMap((f) => (f.label ? [f.label.slice("hold:".length)] : []));
}

/**
 * EVERY ITEM HOLDING A WAIT NOBODY SAID THE REASON FOR: a `hold:*`, `answer:*`, `parked` or blocked field (the kinds that do not clear
 * themselves) with no readable `Waiting-for:` and no `manual` one. `Waiting-for: soon` is here, never a pass. A `manual` wait is not
 * bare: it is counted by `manualWaits`.
 * @param input the items and the time they are read at
 * @param input.items the items whose waits are read
 * @param input.now the time the waits are read at, epoch ms
 * @returns the items holding a wait with no reason
 */
export function bareWaits({ items, now }: ItemsAtClock): BareWait[] {
  return items.flatMap((item) => {
    const needing = fieldsNeedingAReason(item, now);
    const { waits } = declaredWaitsOf(item);
    if (needing.length === 0 || waits.some((w) => w.state !== "unreadable")) return [];
    const isAtOnce = needing.every((f) => f.kind === PARKED_LABEL);
    return { item, fields: needing.map((f) => f.label ?? f.kind), quietSince: item.updatedAt, atOnce: isAtOnce };
  });
}

/**
 * THE WAIT FIELDS THAT NEED A REASON, `parked` only when it stands alone without one. A park is excused by any other thing that says why the row is held: another wait field
 * (named in its own right), a `Not-before:` the gate can read (past or future: a passed date is `unpark-satisfied`'s to act on, not a park without reason), or `needs:chairman`
 * (the chairman's brief is the reason).
 * @param item the item whose fields are read
 * @param now the time, epoch ms
 * @returns the fields that need a reason
 */
function fieldsNeedingAReason(item: WaitItem, now: number): WaitField[] {
  const needing = waitFieldsOf(item, now).filter((f) => !WAIT_FIELDS.find((w) => w.kind === f.kind)?.selfClears);
  const others = waitFieldsOf(item, now).filter((f) => f.kind !== PARKED_LABEL);
  const excused = others.length > 0 || notBeforeDate(item.body) !== null || item.labels.includes(NEEDS_CHAIRMAN_LABEL);
  return excused ? needing.filter((f) => f.kind !== PARKED_LABEL) : needing;
}

/**
 * @param input the items and the time they are read at
 * @param input.items the items whose waits are counted
 * @param input.now the time the waits are read at, epoch ms
 * @returns how many items stand on a `manual` wait, which is COUNTED
 */
export function manualWaits({ items, now }: ItemsAtClock): number {
  return items.filter((item) => waitFieldsOf(item, now).length > 0 && declaredWaitsOf(item).waits.some((w) => w.state === "manual")).length;
}

/**
 * @param at the time, epoch ms, the hours are counted from
 * @param now the time, epoch ms, the hours are counted to
 * @returns hours between them, never negative
 */
export const hoursSince = (at: number, now: number): number => Math.max(0, now - at) / MS_PER_HOUR;

/**
 * @param at the time, epoch ms, the condition became true
 * @param now the time, epoch ms
 * @returns whether the grace after a condition became true has passed
 */
export const isPastGrace = (at: number, now: number): boolean => now - at >= STALE_WAIT_GRACE_MINUTES * MS_PER_MINUTE;
