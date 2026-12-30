// @ts-check
/** What the owning board filed and which steps are done here, written as each happens, so the same call finishes a move and no step is done again. */

import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import { moveRecordOf, saveMoveRecord } from "../move-record.ts";
import type { Refiled } from "../move-record.types.ts";
import type { Move, MoveRouteDependencies, Step } from "../move-route.types.ts";

/**
 * What the owning board filed for `key` in an earlier call, or undefined when none did.
 *
 * @param dependencies what the route acts on
 * @param key the ticket's key
 */
export const earlierMove = (dependencies: MoveRouteDependencies, key: string): Refiled | undefined => find(dependencies.store.get(), key)?.refiled ?? moveRecordOf(dependencies.stateDir, key);

/**
 * Whether the run has ended and never carried the move: only the record of moves keeps it then. PURE.
 *
 * @param entry the run
 */
const isFinishedWithoutRecord = (entry: Entry): boolean => entry.phase === "finished" && entry.refiled === undefined;

/**
 * Add `step` to the progress of the move.
 *
 * @param move the move under way
 * @param step the step that was done
 */
export function noteDone(move: Move, step: Step): void {
  const { deps, key } = move;
  const kept = earlierMove(deps, key);
  if (kept !== undefined) keepRecord(deps, key, withStep(kept, step));
}

/**
 * Write what the owning board filed: in the record of moves, which outlasts the run, and on the run when it has one that is queued or live, or already carries it.
 *
 * @param dependencies what the route acts on
 * @param key the ticket's key
 * @param refiled what was filed, and the steps done
 */
export function keepRecord(dependencies: MoveRouteDependencies, key: string, refiled: Refiled): void {
  saveMoveRecord(dependencies.stateDir, key, refiled);
  const queue = dependencies.store.get();
  const entry = find(queue, key);
  if (entry === undefined || isFinishedWithoutRecord(entry)) return;
  dependencies.store.set({ ...queue, entries: queue.entries.map((each) => (each.ticket.key === key ? { ...each, refiled } : each)) });
}

/**
 * `refiled` with `step` among those done. PURE.
 *
 * @param refiled what the run keeps of its move
 * @param step the step that was done
 */
function withStep(refiled: Refiled, step: Step): Refiled {
  const done = [...(refiled.progress?.done ?? []), step.name];
  return { ...refiled, progress: { ...refiled.progress, done, ...(step.state !== undefined && { state: step.state }) } };
}
