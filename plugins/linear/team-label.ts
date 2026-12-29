// @ts-check
/**
 * The one look-up of a label by name (HEY-579). Linear shows a label inside a group as `Group › Name`, so a ticket writer names it that way; a board that asked for a label of exactly that name found none.
 */
import type { FoundLabel, GroupedName, LabelSearch, TeamLabelsLookup } from "./team-label.types.ts";
import type { LinearCalls } from "./tracker-writes.types.ts";

/** What separates a group from its label's name, in the order looked for: the way Linear shows it first. */
const SEPARATORS = ["›", "/"];

/**
 * The id of the label `text` names that `team` can use, or null when it has none. A read that fails is thrown.
 * @param calls the calls to Linear
 * @param search what is looked for
 */
export async function teamLabelId(calls: Pick<LinearCalls, "query">, search: LabelSearch): Promise<string | null> {
  const grouped = groupedName(search.text);
  const names = grouped === null ? [search.text] : [search.text, grouped.name];
  const { issueLabels }: TeamLabelsLookup = await calls.query(
    "query($names: [String!]!, $team: ID!) { issueLabels(first: 50, filter: { name: { in: $names }, or: [{ team: { id: { eq: $team } } }, { team: { null: true } }] }) { nodes { id name isGroup team { id } parent { name } } } }",
    { names, team: search.team.id });
  return labelMatching(issueLabels.nodes, search);
}

/**
 * The id of the label `text` names among `found`, or null. The first of these that finds one wins: the whole name, the name in the group `text` names, the name in any group. Within each, the team's own label comes
 * before the workspace's. A group, and another team's label, are never a match. PURE.
 * @param found the labels Linear answered
 * @param search what is looked for
 * @param search.text the label as it was written
 * @param search.team the team that must be able to use it
 */
function labelMatching(found: readonly FoundLabel[], { text, team }: LabelSearch): string | null {
  const own = found.filter((label) => !label.isGroup && label.team?.id === team.id);
  const usable = [...own, ...found.filter((label) => !label.isGroup && label.team === null)];
  const grouped = groupedName(text);
  const match = usable.find(({ name }) => name === text) ?? (grouped === null ? undefined : inGroupElsePlain(usable, grouped));
  return match?.id ?? null;
}

/**
 * The label of `usable` that a grouped name stands for: the one in its group, else the one of that name in any group. PURE.
 * @param usable the labels the team can use, its own first
 * @param grouped the group and name written
 * @param grouped.group the group
 * @param grouped.name the label's name
 */
const inGroupElsePlain = (usable: readonly FoundLabel[], { group, name }: GroupedName): FoundLabel | undefined =>
  usable.find((label) => label.name === name && label.parent?.name === group) ?? usable.find((label) => label.name === name);

/**
 * `text` read as a group and a name, split at the first `›`, else at the first `/`; null when it has neither, or a part is empty. PURE.
 * @param text the label as it was written
 */
export function groupedName(text: string): GroupedName | null {
  const separator = SEPARATORS.find((each) => text.includes(each));
  if (separator === undefined) return null;
  const at = text.indexOf(separator);
  const group = text.slice(0, at).trim();
  const name = text.slice(at + separator.length).trim();
  return group === "" || name === "" ? null : { group, name };
}
