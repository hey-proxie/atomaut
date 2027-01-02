/** The holds `release_pr` ends, on purpose and after removals from the merge queue: the label lifted unless something else wants it, the record dropped and the run's file told. */

import { BOARD_HOLDER, HOLD_PREFIX, holdersOf } from "../../../holds/hold-label.ts";
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { QueueHead } from "../../board-view/queue-head.types.ts";
import { firstLine } from "../../decisions/decision-route.ts";
import type { Hold } from "../../merge-holds/decide.types.ts";
import { recordHoldEnd } from "../../merge-holds/ends.ts";
import { wordsOf } from "../../merge-holds/person.ts";
import { amendHolds, readHolds, recordedHolds, without } from "../../merge-holds/store.ts";
import { appendHeldPull } from "../../pull-opening/held-pulls.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { recordRelease } from "../../queue-mends/releases.ts";
import { otherHolderOf } from "../pull-arm-route/hand-hold.ts";
import type { HoldTarget } from "../pull-hold-route.types.ts";
import type { EndedHold, Holder } from "./end-hold.types.ts";
import { directoryOf } from "./run-directory.ts";

const BOARD_LABEL = `${HOLD_PREFIX}${BOARD_HOLDER}`;

/** The holds of `target` that a release ends ended, the one after removals (`removed`) recorded first, or why they did not end, which leaves them. */
export async function endHolds(target: HoldTarget, removed: QueueHead | undefined): Promise<EndedHold> {
  try {
    return await recordedThenEnded(target, removed);
  } catch (error) {
    return { failure: firstLine(error) };
  }
}

/** {@link endHolds} of `target` and `removed`, which may THROW. */
async function recordedThenEnded(target: HoldTarget, removed: QueueHead | undefined): Promise<EndedHold> {
  const { dependencies: { stateDir, now }, pull: { url }, record: { head } } = target;
  const ended = endedWords(target, removed);
  if (removed !== undefined) await recordRelease(stateDir, url, { head, at: now() });
  const holder = ended.length === 0 ? leftAsItIs(target) : await liftedHold(target);
  return { ...holder, ended };
}

/** The words for the holds of `target` that a release ends: its hold on purpose, and the one after removals (`removed`). */
export function endedWords(target: HoldTarget, removed: QueueHead | undefined): readonly string[] {
  const isOnPurpose = recordedHolds(target.dependencies.stateDir)?.[target.pull.url]?.onPurpose !== undefined;
  return [...(removed === undefined ? [] : [`its hold after ${removed.removals} removals from the merge queue`]), ...(isOnPurpose ? ["its hold on purpose"] : [])];
}

/** The label of the pull request of `target` lifted, unless something else wants it, and its record dropped. */
async function liftedHold(target: HoldTarget): Promise<Holder> {
  const wanting = otherHoldOn(target);
  if (wanting === null) {
    if (!(await target.dependencies.codeHost.holdFromQueue(target.pull.url, false))) throw new Error(`${BOARD_LABEL} is still on it on the read back`);
    await recordHoldEnd(target.dependencies.stateDir, { url: target.pull.url, at: target.dependencies.now() });
  }
  dropHold(target, wanting);
  return wanting ?? othersHolding(target);
}

/** What holds the pull request of `target` all the same once the label of the board is off: a round of its ticket, or a person's own label. */
function othersHolding(target: HoldTarget): Holder {
  const { dependencies: { queue }, key, record } = target;
  const entry = queue().entries.find((each) => each.ticket.key === key);
  if (entry !== undefined && isAtARound(entry)) return { stillHeld: `a round of ${key} has not answered`, until: "its answer ends" };
  const labels = holdersOf([...(record.labels ?? [])]).filter((label) => label !== BOARD_LABEL);
  return labels.length === 0 ? { stillHeld: null } : { stillHeld: `it carries ${labels.join(", ")}`, until: "taking the label off ends" };
}

/** Whether a round of a run, by its `phase`, its `review` and whether it is a `talk` session, is queued or under way. PURE. */
const isAtARound = ({ phase, review, talk }: Entry): boolean => phase !== "finished" && review !== undefined && talk !== true;

/** The run's file told that the hold of `target` is over, and what holds the pull request all the same. THROWS when the record of holds cannot be read. */
function leftAsItIs(target: HoldTarget): Holder {
  const { dependencies, pull, record } = target;
  const known = readHolds(dependencies.stateDir)[pull.url];
  tellRunReleased(target);
  const labels = holdersOf([...(record.labels ?? [])]);
  const byRecord = known === undefined ? null : wordsOf(known);
  if (byRecord !== null) return { stillHeld: byRecord, until: untilOf(known) };
  return labels.length === 0 ? { stillHeld: null } : { stillHeld: `it carries ${labels.join(", ")}`, until: untilOf(undefined) };
}

/** What ends the hold of `hold`, or, for one of a round alone or a label with no record, what stands for it. PURE. */
function untilOf(hold: Hold | undefined): string {
  if (hold?.byHand !== undefined) return "`arm` ends";
  if (hold?.person !== undefined) return "lifting it on GitHub ends";
  if (hold?.review !== undefined) return "an approving review ends";
  if (hold?.ask !== undefined) return "answering the run's ask ends";
  return hold === undefined ? "taking the label off ends" : "the round's answer ends";
}

/** What else wants `hold:board` on the pull request of `target` than the holds being ended, or null when nothing does. THROWS when the record of holds cannot be read. */
function otherHoldOn(target: HoldTarget): Holder | null {
  const { dependencies: { stateDir, queue, codeHost, now }, pull, record } = target;
  const held = readHolds(stateDir);
  if (held[pull.url] === undefined) return null;
  const stillHeld = otherHolderOf({ stateDir, queue, held, codeHost, now }, { url: pull.url, head: record.head }, "onPurpose");
  return stillHeld === null ? null : { stillHeld, until: untilOf(withoutKeys(held[pull.url], "onPurpose")) };
}

/**
 * The record of the pull request of `target` dropped, or only its hold on purpose when something else (`wanting`) wants the label; then the run's file told, at once, so the sweep does not take the old line in again.
 */
function dropHold(target: HoldTarget, wanting: Holder | null): void {
  const { dependencies: { stateDir }, pull: { url } } = target;
  amendHolds(stateDir, (holds) => (wanting === null || holds[url] === undefined ? without(holds, url) : { ...holds, [url]: withoutKeys(holds[url], "onPurpose") }));
  tellRunReleased(target);
}

/** A line of the run's file that says the hold on the pull request of `target` is over. */
function tellRunReleased(target: HoldTarget): void {
  const { dependencies, pull: { url }, key } = target;
  const { stateDir } = dependencies;
  appendHeldPull(directoryOf(stateDir, key), { url, held: false, reason: "released", who: null, at: new Date(dependencies.now()).toISOString() });
}
