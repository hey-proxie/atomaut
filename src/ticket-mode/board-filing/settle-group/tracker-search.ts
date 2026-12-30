// @ts-check
/**
 * Which ticket the tracker already has that says what a group of filings says.
 */
import { recentlyArchivedIn } from "../../tracker-upkeep/state.ts";
import { coveredBy } from "../covering.ts";
import type { Covering } from "../covering.types.ts";
import type { PassState } from "../pass-state.ts";
import { membersOf } from "../pending.ts";
import type { PendingGroup } from "../pending.types.ts";
import { coveringOf } from "../same-defect.ts";
import type { TicketGroup } from "../settle-group.types.ts";

/**
 * What the tracker says of `group`. A ticket covers a detector's item by naming its target, and a finding by naming its title or by a title like it; the last needs a tracker that takes comments, and never overrules a person's release.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 */
export function compared(state: PassState, group: TicketGroup): Promise<Covering> {
  const { source } = state.ctx;
  const tracker = { source, at: state.at, recentlyArchived: () => recentlyArchivedIn(state.ctx.settings.stateDir) };
  const { first } = group;
  if (first.kind === "detector") return coveredBy(tracker, state.say, first.target);
  if (group.released || source.comment === undefined) return coveredBy(tracker, state.say, first.title);
  return coveringOf(tracker, state.say, { title: first.title, runKeys: runKeysOf(group), heldTitles: state.marked.lastHeld.map(({ title }) => title) });
}

/**
 * The runs that found `group`, each once. PURE.
 * @param group filings of one defect, the one that stands for them first
 */
export const runKeysOf = (group: PendingGroup): string[] => [...new Set(membersOf(group).flatMap(({ runKey }) => (runKey === null ? [] : [runKey])))];
