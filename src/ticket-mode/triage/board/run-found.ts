// @ts-check
/**
 * What the record keeps of a run's result (HEY-675): its counts, and a verdict for each note it judged or could not read, with the group it was put in. PURE.
 */
import type { HeldGroup } from "../../board-filing/held/held.types.ts";
import type { TriageFound, TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import type { Checked, Group, TriageResult } from "../triage.types.ts";
import type { Unreadable } from "./held-notes.types.ts";
import type { Kept } from "./run-found.types.ts";

const membersOf = (groups: readonly HeldGroup[], id: string): string[] => groups.find((group) => group.id === id)?.members.map((member) => member.id) ?? [];

const groupOf = (groups: readonly Group[], id: string): Pick<TriageVerdict, "group"> => {
  const group = groups.find(({ ids }) => ids.includes(id));
  return group === undefined ? {} : { group };
};

/**
 * The verdicts of `result` as the record keeps them, each with the findings judged and their text. A note whose text cannot be read is kept as unsure, for the owner, so that it starts no further run. A note an
 * earlier run judged, which this run's grouping took, is kept again with its group.
 * @param kept the run's start, its groups, the notes it read and those it could not, those tried a second time, the earlier verdicts offered to the grouping and the result
 */
export function keptVerdicts(kept: Kept): TriageVerdict[] {
  const { at, groups, notes, unreadable, retried, earlier, result } = kept;
  const texts = new Map(notes.map(({ id, members }) => [id, members]));
  const judged = result.verdicts.map((verdict) => ({
    id: verdict.id, at, members: membersOf(groups, verdict.id), verdict, text: texts.get(verdict.id) ?? [], ...groupOf(result.groups, verdict.id), ...(retried.has(verdict.id) && { isRetried: true }),
  }));
  const joined = earlier.flatMap((each) => {
    const group = groupOf(result.groups, each.id);
    return group.group === undefined ? [] : { ...each, ...group };
  });
  return [...judged, ...joined, ...unreadable.map((each) => unreadVerdict(each, at, membersOf(groups, each.id)))];
}

function unreadVerdict({ id, why }: Unreadable, at: number, members: readonly string[]): TriageVerdict {
  const verdict: Checked = { id, verdict: "unsure", impact: "Its text could not be read.", importance: "medium", refused: `its text could not be read: ${why}` };
  return { id, at, members, verdict, text: [] };
}

/**
 * The counts of `result`, over a run handed `ids` notes.
 * @param result what the run answered
 * @param ids the notes it was handed
 */
export function foundIn(result: TriageResult, ids: readonly string[]): TriageFound {
  const { groups, refused, closing, unjudged, failures, usd, readerTokens } = result;
  const taken = new Set([...closing, ...groups.flatMap((group) => group.ids)]);
  return { groups, refusedGroups: refused.length, closing, left: ids.filter((id) => !taken.has(id)).length, unjudged, failures, usd, readerTokens };
}
