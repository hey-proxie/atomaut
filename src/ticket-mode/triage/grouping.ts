// @ts-check
/**
 * What the board takes of the grouping session's answer (HEY-675). PURE: the session proposes, and these rules decide which groups may become a ticket.
 */
import type { GroupRules, TakenGroup } from "./grouping.types.ts";
import { rootOf } from "./proof.ts";
import type { Checked, Group, Grouping, Note } from "./triage.types.ts";

/** The least notes a ticket made only of small ones holds. */
const LEAST_SMALL = 3;
/** The least notes, and tickets that found them, of a ticket made only of notes about one page or reading. */
const LEAST_SEEN_ONCE = 2;

/** Whether `note` or its `verdict` names an escalation item, so that a person decides it. */
const isPersons = (note: Note, verdict: Checked): boolean => note.escalation !== undefined || verdict.escalation !== undefined;

/** Whether `note` may go in a group: its `verdict` is `file` or `small`, and it is not a person's to decide. */
export const isGroupable = (note: Note, verdict: Checked): boolean => (verdict.verdict === "file" || verdict.verdict === "small") && !isPersons(note, verdict);

const findersOf = (notes: readonly Note[]): number => new Set(notes.flatMap(({ members }) => members.map(({ from }) => from))).size;

/**
 * The proposed groups that may become tickets, each with the duplicates that lead into it, and the refused ones with why. A refused group's notes stay held.
 * @param proposed the session's groups
 * @param notes the run's notes
 * @param verdicts their checked verdicts
 */
export function acceptedGroups(proposed: readonly Group[], notes: readonly Note[], verdicts: readonly Checked[]): Grouping {
  const rules: GroupRules = { notes: new Map(notes.map((note) => [note.id, note])), verdicts: new Map(verdicts.map((each) => [each.id, each])), taken: new Set() };
  const judged = proposed.map((group) => takenIfAccepted(rules, group));
  return { groups: judged.flatMap(({ group, why }) => (why === undefined ? [withDuplicates(group, rules)] : [])), refused: judged.flatMap(({ group, why }) => (why === undefined ? [] : { group, why })) };
}

/** `group` with why the `rules` refuse it; an accepted one takes its notes, so that no later group holds them. */
function takenIfAccepted(rules: GroupRules, group: Group): TakenGroup {
  const why = whyRefused(rules, group);
  if (why === undefined) for (const id of group.ids) rules.taken.add(id);
  return { group, why };
}

/** Why `group` is no ticket, by the run's `notes`, their `verdicts` and the ids already `taken`; undefined when it may be one. */
function whyRefused({ notes, verdicts, taken }: GroupRules, group: Group): string | undefined {
  if (new Set(group.ids).size !== group.ids.length || group.ids.some((id) => taken.has(id))) return "it holds a note twice";
  const members = group.ids.flatMap((id) => notes.get(id) ?? []);
  if (members.length !== group.ids.length || group.ids.some((id) => !verdicts.has(id))) return "it holds an unknown or unjudged note";
  if (members.some((note) => !isGroupable(note, verdicts.get(note.id) as Checked))) return "it holds a note that is closed, unsure, a duplicate or a person's to decide";
  if (isOnePage(members)) return "it is about one page or case";
  if (members.every(({ id }) => verdicts.get(id)?.verdict === "small") && members.length < LEAST_SMALL) return "its notes are small and fewer than three";
  return undefined;
}

/** Whether every one of `members` was seen once, and they are too few or from too few tickets to name a rule. */
function isOnePage(members: readonly Note[]): boolean {
  const isAllSeenOnce = members.every(({ isSeenOnce }) => isSeenOnce === true);
  return isAllSeenOnce && Math.min(members.length, findersOf(members)) < LEAST_SEEN_ONCE;
}

/** `group` with those of `notes` that `verdicts` judge a duplicate of one of its own, a person's to decide left out. */
function withDuplicates(group: Group, { notes, verdicts }: GroupRules): Group {
  const held = new Set(group.ids);
  const joined = verdicts.values().filter((each) => each.verdict === "duplicate" && !isPersons(notes.get(each.id) as Note, each) && held.has(rootOf(verdicts, each)?.id ?? "")).toArray();
  return { ...group, ids: [...group.ids, ...joined.map(({ id }) => id)] };
}
