// @ts-check
/** The fields that make an item wait: which there are, what to remove to end one, and who must. Relative imports only: `work-gate.ts` imports this file before any build. */
import type { WaitField, WaitItem } from "../holds/wait-condition.types.ts";
import { fleetHoldUntil, notBeforeDate } from "../holds/waiting-condition.ts";
import { ANSWER_PREFIX, BLOCKED_LABEL, LANE_ANY_LABEL, LANE_PREFIX } from "../project/project-vocabulary.ts";
import type { Wait } from "./waiting-for-parsing.types.ts";

/** The label of a row held out of the queue on purpose; `work-gate.ts` exports the same string as `PARKED_LABEL`, restated because that file imports this one. */
export const PARKED_LABEL = "parked";

/**
 * EVERY KIND OF WAIT FIELD THE GATE READS, and whether it CLEARS ITSELF. A clock and a `blockedBy` edge do: the date passes, GitHub
 * drops a closed blocker. `hold:*`, `answer:*` and `blocked` do NOT, so each needs a `Waiting-for:` condition, and an item carrying one
 * without it is `wait-without-reason`. A field alone says THAT something waits and never WHAT for, so a wait outlives its reason
 * unless it names its condition. `parked` clears only when somebody takes it off, so the stall signals read it like a `hold:*`.
 *
 * The gate lifts a pull request's `hold:*` once every `Waiting-for:` it declares is `merged` or `closed` and true (`liftableHolds`).
 * A session lifts everything else.
 */
export const WAIT_FIELDS = Object.freeze([
  { kind: "Not-before", selfClears: true },
  { kind: "Fleet-hold-until", selfClears: true },
  { kind: "hold:*", selfClears: false },
  { kind: `${ANSWER_PREFIX}*`, selfClears: false },
  { kind: BLOCKED_LABEL, selfClears: false },
  { kind: PARKED_LABEL, selfClears: false },
  { kind: "blockedBy", selfClears: true },
]);

/**
 * THE EXACT FIELDS TO REMOVE, one instruction each: the `Waiting-for:` line, and every wait field that does not clear itself.
 * @param item the item the wait stands on
 * @param wait the wait whose condition is true
 * @param now the time, epoch ms, the fields are read at
 * @returns one removal instruction per field
 */
export function fieldsToRemove(item: WaitItem, wait: Wait, now: number): string[] {
  const labels = waitFieldsOf(item, now).flatMap((f) => (f.label ? `the \`${f.label}\` label` : []));
  return [`the \`Waiting-for: ${wait.text}\` line (or the hold marker comment carrying it)`, ...labels];
}

/**
 * THE WAIT FIELDS THIS ITEM CARRIES, by `WAIT_FIELDS` kind, with the label that is the field where it is one.
 * A clock field counts only while it is still in the future, as `waitingOn` reads it.
 * @param item the item whose fields are read
 * @param now the time, epoch ms, that a clock field must still lie ahead of
 */
export function waitFieldsOf(item: WaitItem, now: number): WaitField[] {
  const found: WaitField[] = [];
  const isFuture = (iso: string | null) => iso !== null && Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso) > now;
  if (isFuture(notBeforeDate(item.body))) found.push({ kind: "Not-before", label: null });
  if (isFuture(fleetHoldUntil(item.body))) found.push({ kind: "Fleet-hold-until", label: null });
  found.push(...labelWaitFieldsOf(item.labels));
  if (item.openBlockers > 0) found.push({ kind: "blockedBy", label: null });
  return found;
}

function labelWaitFieldsOf(labels: string[]): WaitField[] {
  const found: WaitField[] = [];
  for (const label of labels) {
    if (label.startsWith("hold:")) found.push({ kind: "hold:*", label });
    else if (label.startsWith(ANSWER_PREFIX)) found.push({ kind: `${ANSWER_PREFIX}*`, label });
    else if (label === BLOCKED_LABEL) found.push({ kind: BLOCKED_LABEL, label });
    else if (label === PARKED_LABEL) found.push({ kind: PARKED_LABEL, label });
  }
  return found;
}

/**
 * WHO MUST REMOVE THE WAIT: the session whose `hold:` label it is; else the row's lane owner; else `product-manager`, the first
 * reader for rows and process (`org-routing-and-timers.md`). `lane:any` is nobody's.
 * @param item the item the wait stands on
 * @returns the session that must remove the wait
 */
export function setterOf(item: WaitItem): string {
  const hold = item.labels.find((label) => label.startsWith("hold:"));
  if (hold) return hold.slice("hold:".length);
  const lane = item.labels.find((label) => label.startsWith(LANE_PREFIX) && label !== LANE_ANY_LABEL);
  return lane ? lane.slice(LANE_PREFIX.length) : "product-manager";
}
