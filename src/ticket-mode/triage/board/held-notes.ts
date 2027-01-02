// @ts-check
/**
 * Held groups as the notes a run judges (HEY-675): each finding's whole text read from its run's files. A group with a text that cannot be read is not judged, since `file_ticket` would refuse it too.
 */
import { isSeenOnce } from "../../board-filing/held/held.ts";
import type { HeldEntry, HeldGroup } from "../../board-filing/held/held.types.ts";
import type { FindingsBoard, WholeText } from "../../board-filing/into-ticket/into-ticket.types.ts";
import { wholeTexts } from "../../board-filing/into-ticket/whole-text.ts";
import type { NoteMember } from "../triage.types.ts";
import type { HeldNotes, ReadNote } from "./held-notes.types.ts";

/**
 * The notes of `groups`, and for each group with no whole text, why.
 * @param board the board's state and queue
 * @param groups the groups to judge
 * @param entries the held filings the groups were made of
 */
export async function heldNotesOf(board: FindingsBoard, groups: readonly HeldGroup[], entries: readonly HeldEntry[]): Promise<HeldNotes> {
  const ids = new Set(groups.flatMap(({ members }) => members.map(({ id }) => id)));
  const texts = await wholeTexts(board, entries.filter(({ id }) => ids.has(id)));
  const read = groups.map((group) => noteOf(group, texts));
  return { notes: read.flatMap(({ note }) => note ?? []), unreadable: read.flatMap(({ unreadable }) => unreadable ?? []) };
}

function noteOf(group: HeldGroup, texts: ReadonlyMap<string, WholeText>): ReadNote {
  const { id, severity, escalation, why, members } = group;
  const missing = members.map((member) => texts.get(member.id)).find((text) => typeof text?.text !== "string");
  if (missing !== undefined || members.some((member) => !texts.has(member.id))) return { unreadable: { id, why: missing?.textMissing ?? "it is no longer held" } };
  const findings: NoteMember[] = members.map((member) => {
    const { text, repository } = texts.get(member.id) as WholeText;
    return { title: member.title, description: text as string, from: member.runKey, repository };
  });
  return { note: { id, ...(severity !== undefined && { severity }), ...(escalation !== null && { escalation }), ...(isSeenOnce(why) && { isSeenOnce: true }), members: findings } };
}
