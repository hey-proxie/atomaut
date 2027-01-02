// @ts-check
/**
 * The kept verdicts that still stand (HEY-675): each on a note that is still held, is triage's to judge, and holds no finding nobody judged. PURE.
 */
import { isSeenOnce } from "../../board-filing/held/held.ts";
import type { HeldGroup, HeldWhy } from "../../board-filing/held/held.types.ts";
import type { TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import type { Note } from "../triage.types.ts";
import type { Standing } from "./standing.types.ts";

/** What a note left to someone else is held for: a person, another board, a rule that gathers it, and the board's own next try. */
const LEFT_OUT: ReadonlySet<HeldWhy> = new Set(["escalation", "moved", "gathered", "retry"]);

/** Whether triage judges a group: workers' findings and writer requests, by the `why` it is held for and its `members`, not the board's own detector items. */
export const isJudged = ({ why, members }: HeldGroup): boolean => !LEFT_OUT.has(why) && members.every(({ runKey }) => runKey !== null);

/** Whether `verdict` covers every one of a group's `members` as it is now. */
export const isCovering = (verdict: Pick<TriageVerdict, "members">, { members }: HeldGroup): boolean => members.every(({ id }) => verdict.members.includes(id));

/**
 * Those of `verdicts` that stand over the held `groups`, each with its group and its note.
 * @param verdicts what the record keeps
 * @param groups the held filings as groups
 */
export function standingOf(verdicts: readonly TriageVerdict[], groups: readonly HeldGroup[]): Standing[] {
  const held = new Map(groups.filter(isJudged).map((group) => [group.id, group]));
  const reopened = new Set(verdicts.flatMap((each) => (each.reopened === undefined ? [] : each.members)));
  return verdicts.flatMap((kept) => {
    const group = held.get(kept.id);
    if (group === undefined || !isCovering(kept, group)) return [];
    return { kept, group, note: noteOfKept(kept, group), isReopened: group.members.some(({ id }) => reopened.has(id)) };
  });
}

/** The note of a kept verdict of `id`, with its `text` as it was judged, and the `severity`, `escalation` and `why` its held group has now. */
function noteOfKept({ id, text }: TriageVerdict, { severity, escalation, why }: HeldGroup): Note {
  return { id, ...(severity !== undefined && { severity }), ...(escalation !== null && { escalation }), ...(isSeenOnce(why) && { isSeenOnce: true }), members: text };
}
