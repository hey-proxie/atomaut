/** The hold on purpose ended: the label lifted unless something else wants it, the record dropped and the run's file told. */

import { holdersOf } from "../../../holds/hold-label.ts";
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { firstLine } from "../../decisions/decision-route.ts";
import { recordHoldEnd } from "../../merge-holds/ends.ts";
import { wordsOf } from "../../merge-holds/person.ts";
import { amendHolds, readHolds, recordedHolds, without } from "../../merge-holds/store.ts";
import { appendHeldPull } from "../../pull-opening/held-pulls.ts";
import { otherHolderOf } from "../pull-arm-route/hand-hold.ts";
import type { HoldTarget } from "../pull-hold-route.types.ts";
import type { EndedHold } from "./end-hold.types.ts";
import { directoryOf } from "./run-directory.ts";

/** The hold on purpose of `target` ended, or why it did not end, which leaves it. */
export async function endPurpose(target: HoldTarget): Promise<EndedHold> {
  try {
    return await endedHold(target);
  } catch (error) {
    return { failure: firstLine(error) };
  }
}

/** The label of the pull request of `target` lifted, unless something else wants it, and its record dropped. A pull request the record does not hold on purpose keeps its label and its record: they are not this release's. */
async function endedHold(target: HoldTarget): Promise<EndedHold> {
  if (recordedHolds(target.dependencies.stateDir)?.[target.pull.url]?.onPurpose === undefined) return leftAsItIs(target);
  const stillHeld = otherHoldOn(target);
  if (stillHeld === null) {
    if (!(await target.dependencies.codeHost.holdFromQueue(target.pull.url, false))) return { failure: "hold:board is still on it on the read back" };
    await recordHoldEnd(target.dependencies.stateDir, { url: target.pull.url, at: target.dependencies.now() });
  }
  dropHold(target, stillHeld);
  return { stillHeld };
}

/** The run's file told that the hold of `target` is over, and what holds the pull request all the same. THROWS when the record of holds cannot be read. */
function leftAsItIs(target: HoldTarget): EndedHold {
  const { dependencies, pull, record } = target;
  const known = readHolds(dependencies.stateDir)[pull.url];
  tellRunReleased(target);
  const labels = holdersOf([...(record.labels ?? [])]);
  const byRecord = known === undefined ? null : wordsOf(known);
  return { stillHeld: byRecord ?? (labels.length === 0 ? null : `it carries ${labels.join(", ")}`) };
}

/** What else wants `hold:board` on the pull request of `target` than its hold on purpose, or null when nothing does. THROWS when the record of holds cannot be read. */
function otherHoldOn(target: HoldTarget): string | null {
  const { dependencies: { stateDir, queue, codeHost, now }, pull, record } = target;
  const held = readHolds(stateDir);
  return held[pull.url] === undefined ? null : otherHolderOf({ stateDir, queue, held, codeHost, now }, { url: pull.url, head: record.head }, "onPurpose");
}

/**
 * The record of the pull request of `target` dropped, or only its hold on purpose when something else (`stillHeld`) wants the label; then the run's file told, at once, so the sweep does not take the old line in again.
 */
function dropHold(target: HoldTarget, stillHeld: string | null): void {
  const { dependencies: { stateDir }, pull: { url } } = target;
  amendHolds(stateDir, (holds) => (stillHeld === null || holds[url] === undefined ? without(holds, url) : { ...holds, [url]: withoutKeys(holds[url], "onPurpose") }));
  tellRunReleased(target);
}

/** A line of the run's file that says the hold on the pull request of `target` is over. */
function tellRunReleased(target: HoldTarget): void {
  const { dependencies, pull: { url }, key } = target;
  const { stateDir } = dependencies;
  appendHeldPull(directoryOf(stateDir, key), { url, held: false, reason: "released", who: null, at: new Date(dependencies.now()).toISOString() });
}
