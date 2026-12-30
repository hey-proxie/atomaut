// @ts-check
/**
 * The detector items that have been held long enough to be filed.
 */
import { decisionOf, descriptionOf, titleOf } from "../detectors.ts";
import type { Candidate } from "../detectors.types.ts";
import { firstSeen } from "../ledger.ts";
import { didFileMovedItem } from "../moved.ts";
import type { PassState } from "../pass-state.ts";
import type { PendingDetector } from "../pending.types.ts";

const HOUR_MS = 60 * 60 * 1000;

/**
 * The detector items that are due and are this board's to file, the oldest first.
 * @param state the pass
 */
export async function dueDetectors(state: PassState): Promise<PendingDetector[]> {
  const due = state.candidates.filter(({ id }) => isDue(state, id)).map((candidate) => detectorOf(state, candidate)).toSorted((a, b) => a.since - b.since);
  const mine: PendingDetector[] = [];
  for (const each of due) if (!(await didSendIfMoved(state, each))) mine.push(each);
  return mine;
}

/**
 * Whether the item `id` has been held for longer than the setting's hours and nothing leaves it alone.
 * @param state the pass
 * @param id the item's id
 */
function isDue(state: PassState, id: string): boolean {
  const first = firstSeen(state.ledger, id);
  return first !== undefined && state.at - first > state.ctx.settings.filing.afterHours * HOUR_MS && !state.isDone(id) && !state.isResting(id);
}

/**
 * The detector item `candidate`, as a pending filing. It ranks as a defect.
 * @param state the pass
 * @param candidate the item
 */
function detectorOf(state: PassState, candidate: Candidate): PendingDetector {
  const { id, kind, target } = candidate;
  const title = titleOf(candidate);
  return { kind: "detector", id, title, runKey: null, target, severity: "defect", since: firstSeen(state.ledger, id) ?? state.at, released: state.marked.released.has(id),
    filing: { title, description: descriptionOf(candidate), who: "the board", decision: decisionOf(kind) } };
}

/**
 * Send the due item `item` to the board that owns its repository, or hold it, when this board holds that repository because it moved (HEY-217): true when it did.
 * @param state the pass
 * @param item a detector item that is due
 */
function didSendIfMoved(state: PassState, item: PendingDetector): Promise<boolean> {
  const { id, title, filing, since } = item;
  return didFileMovedItem(state.movedPass(), state.ctx.store.get(), { id, runKey: null, title, filing, since, item: state.candidates.find((candidate) => candidate.id === id), unconfirmed: state.ledger.unconfirmed?.[id] });
}
