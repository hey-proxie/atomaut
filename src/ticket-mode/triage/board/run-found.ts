/**
 * What the record keeps of a run's result (HEY-675): its counts, and a verdict for each note it judged or could not read. PURE.
 */
import type { HeldGroup } from "../../board-filing/held/held.types.ts";
import type { TriageFound, TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import type { Checked, TriageResult } from "../triage.types.ts";
import type { Unreadable } from "./held-notes.types.ts";
import type { Kept } from "./run-found.types.ts";

const membersOf = (groups: readonly HeldGroup[], id: string): string[] => groups.find((group) => group.id === id)?.members.map((member) => member.id) ?? [];

/**
 * The verdicts of `result` as the record keeps them, each with the findings judged and their text. A note whose text cannot be read is kept as unsure, for the owner, so that it starts no further run.
 * @param kept the run's start, its groups, the notes it read and those it could not, and its result
 */
export function keptVerdicts(kept: Kept): TriageVerdict[] {
  const { at, groups, notes, unreadable, result } = kept;
  const texts = new Map(notes.map(({ id, members }) => [id, members]));
  const judged = result.verdicts.map((verdict) => ({ id: verdict.id, at, members: membersOf(groups, verdict.id), verdict, text: texts.get(verdict.id) ?? [] }));
  return [...judged, ...unreadable.map((each) => unreadVerdict(each, at, membersOf(groups, each.id)))];
}

function unreadVerdict({ id, why }: Unreadable, at: number, members: readonly string[]): TriageVerdict {
  const verdict: Checked = { id, verdict: "unsure", impact: "Its text could not be read.", importance: "medium", refused: `its text could not be read: ${why}` };
  return { id, at, members, verdict, text: [] };
}

/**
 * The counts of `result`, over a run handed `notes` notes.
 * @param result what the run answered
 * @param notes how many notes it was handed
 */
export function foundIn(result: TriageResult, notes: number): TriageFound {
  const { groups, refused, closing, unjudged, failures, usd, readerTokens } = result;
  const taken = new Set([...closing, ...groups.flatMap(({ ids }) => ids)]);
  return { groups, refusedGroups: refused.length, closing, left: notes - taken.size, unjudged, failures, usd, readerTokens };
}
