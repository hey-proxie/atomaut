// @ts-check
/**
 * Which ticket the tracker already has that says what a group of filings says.
 */
import { recentlyArchivedIn } from "../../tracker-upkeep/state.ts";
import type { PassState } from "../pass-state.ts";
import { membersOf, placeField } from "../pending.ts";
import type { PendingGroup } from "../pending.types.ts";
import type { TicketGroup } from "../settle-group.types.ts";
import { coveredBy } from "./covering.ts";
import type { Covering } from "./covering.types.ts";
import { coveringOf } from "./same-defect.ts";

/**
 * What the tracker says of `group`. A ticket covers a detector's item by naming its target, and a finding by naming its title, by a title like it or by the same place; the last two need a tracker that takes comments, pass over a ticket that holds another finding of the same worker, and neither overrules a person's release.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 */
export function compared(state: PassState, group: TicketGroup): Promise<Covering> {
  const { source } = state.ctx;
  const tracker = { source, at: state.at, recentlyArchived: () => recentlyArchivedIn(state.ctx.settings.stateDir) };
  const { first } = group;
  if (first.kind === "detector") return coveredBy(tracker, state.say, first.target);
  if (group.released || source.comment === undefined) return coveredBy(tracker, state.say, first.title);
  return coveringOf(tracker, state.say, { title: first.title, ...placeField(first.filing), runKeys: runKeysOf(group), heldTitles: state.marked.lastHeld.map(({ title }) => title) });
}

/**
 * The runs that found `group`, each once. PURE.
 * @param group filings of one defect, the one that stands for them first
 */
export const runKeysOf = (group: PendingGroup): string[] => [...new Set(membersOf(group).flatMap(({ runKey }) => (runKey === null ? [] : [runKey])))];
