// @ts-check
/**
 * The browser loads this file as it is, with its types stripped, so it imports nothing and uses no Node API. PURE throughout.
 */

/** A label on a ticket, and the group it belongs to, or `null` for a label in no group: see `source.ts`. */
export type ViewLabel = Readonly<{ name: string; group: string | null }>;

/** The part of a ticket these filters read. A ticket with no `labels`, as a source that reads none gives, has no label of any row. */
export type Labelled = Readonly<{ labels?: readonly ViewLabel[] }>;

/** The name of the row of labels that belong to no group. */
export const UNGROUPED = "Labels";

/** One chip of a row: a label, or `null` for "no label of this row", what it reads, how many listed tickets it matches, and whether it is chosen. */
export type LabelChip = Readonly<{ label: string | null; text: string; count: number; choice: string; pressed: boolean }>;

/** One row of chips: its group (`null` for the labels in no group), the name it is shown under, its chips, and whether All is pressed. */
export type LabelRow = Readonly<{ group: string | null; name: string; chips: readonly LabelChip[]; all: boolean }>;

/**
 * What a chosen chip is remembered as: its group and label, as JSON, so neither a group's nor a label's name can be mistaken for the other's
 * however it is spelled. `label` is `null` for the chip of the tickets with no label of the row.
 * @param group the row's group, or null for the labels in no group
 * @param label the label's name, or null for the chip of the tickets with no label of the row
 */
export const labelChoice = (group: string | null, label: string | null): string => JSON.stringify([group, label]);

/**
 * The ticket's labels of one row: those of the group, or, for `null`, those in no group.
 * @param ticket the ticket whose labels are read
 * @param group the row's group, or null for the labels in no group
 */
const labelsOf = (ticket: Labelled, group: string | null): string[] => (ticket.labels ?? []).filter((label) => label.group === group).map((label) => label.name);

/**
 * A row's chips in order: its labels, most tickets first and then by name, and the chip of the tickets with none of its labels last.
 * @param a the first of the two chips compared
 * @param b the second of the two chips compared
 */
const chipOrder = (a: LabelChip, b: LabelChip): number => (a.label === null ? 1 : 0) - (b.label === null ? 1 : 0) || b.count - a.count || a.text.localeCompare(b.text);

/**
 * The tickets that meet the label filters chosen. The rows are made from `options.listed`, the tickets the page shows, and `options.universe`, the wider list
 * that {@link labelRows} keeps a chosen chip for. A chosen chip with no listed ticket still applies, so the list can be empty while the chip is pressed.
 * @param tickets the tickets to filter
 * @param chosen the remembered choices, as {@link labelChoice} gives them
 * @param options the tickets the rows are made from, and the wider list
 * @param options.listed the tickets the page shows, which make the rows
 * @param options.universe the wider list that keeps a chosen chip
 */
export function withLabels<T extends Labelled>(
  tickets: readonly T[],
  chosen: ReadonlySet<string>,
  options: { listed?: readonly Labelled[]; universe?: readonly Labelled[] } = {},
): T[] {
  const { listed = tickets, universe = listed } = options;
  const rows = labelRows(listed, chosen, universe);
  return tickets.filter((t) => meetsLabels(t, rows));
}

/**
 * Whether a ticket meets every row with a chosen chip: it has one of that row's chosen labels, or, where "(no <name>)" is chosen, none of the
 * row's labels. `rows` are the rows `labelRows` made for the listed tickets, so a remembered choice that names no chip filters nothing.
 * A choice remembered in the browser can name a label that a rename or a narrowed list has removed; applied, it would hide every ticket behind a row whose All chip still reads as pressed.
 * @param ticket the ticket to test
 * @param rows the label rows the chosen chips are read from
 */
export function meetsLabels(ticket: Labelled, rows: readonly LabelRow[]): boolean {
  return rows.every((row) => {
    const pressed = row.chips.filter((c) => c.pressed);
    if (pressed.length === 0) return true;
    const has = labelsOf(ticket, row.group);
    return pressed.some((c) => (c.label === null ? has.length === 0 : has.includes(c.label)));
  });
}

/**
 * The label rows for the listed tickets and the remembered choices: a row for each group any ticket has a label of, by name, then the row of
 * labels in no group when there are any. A row's chips are its labels, most tickets first and then by name, then "(no <name>)" when some
 * tickets have none of them. A chosen chip that only `universe` (the wider list) has is kept, at 0, with its row, so a choice made in one project still reads on the next.
 * No group's name is special-cased: a row is made for whatever groups the tickets carry, and a list with no labels has no rows.
 * @param tickets the listed tickets the rows are made from
 * @param chosen the remembered choices
 * @param universe the wider list whose chosen chips are kept, at 0, with their rows
 */
export function labelRows(tickets: readonly Labelled[], chosen: ReadonlySet<string>, universe: readonly Labelled[] = tickets): LabelRow[] {
  const chips = new Map<string | null, LabelChip[]>(rowsOf(tickets, chosen).map((row) => [row.group, [...row.chips]]));
  for (const row of rowsOf(universe, chosen)) keepChosenChips(chips, row);
  const order = [...chips.keys()].sort((a, b) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)));
  return order.map((group) => {
    const ordered = [...(chips.get(group) ?? [])].sort(chipOrder);
    return { group, name: group ?? UNGROUPED, chips: ordered, all: !ordered.some((c) => c.pressed) };
  });
}

/**
 * The rows of `tickets` alone, with their chips counted over them: see {@link labelRows}. A ticket counts once for a label, however many times a tracker lists it.
 * The "(no <name>)" chip lets the tickets still to be labelled be found.
 * @param tickets the tickets to count
 * @param chosen the remembered choices, which mark the pressed chips
 */
function rowsOf(tickets: readonly Labelled[], chosen: ReadonlySet<string>): LabelRow[] {
  const groups = countsByGroup(tickets);
  return [...groups.keys()].map((group) => rowOf({ group, counts: groups.get(group) ?? new Map<string, number>(), tickets, chosen }));
}

function countsByGroup(tickets: readonly Labelled[]): Map<string | null, Map<string, number>> {
  const groups = new Map<string | null, Map<string, number>>();
  for (const ticket of tickets) countTicket(groups, ticket);
  return groups;
}

function countTicket(groups: Map<string | null, Map<string, number>>, ticket: Labelled): void {
  const seen = new Set<string>();
  (ticket.labels ?? []).forEach(({ name, group }) => {
    const counts = groups.get(group) ?? new Map<string, number>();
    groups.set(group, counts);
    if (seen.has(labelChoice(group, name))) return;
    seen.add(labelChoice(group, name));
    counts.set(name, (counts.get(name) ?? 0) + 1);
  });
}

function rowOf({ group, counts, tickets, chosen }: { group: string | null; counts: Map<string, number>; tickets: readonly Labelled[]; chosen: ReadonlySet<string> }): LabelRow {
  const name = group ?? UNGROUPED;
  const chip = (label: string | null, text: string, count: number): LabelChip => {
    const choice = labelChoice(group, label);
    return { label, text, count, choice, pressed: chosen.has(choice) };
  };
  const labels = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([label, count]) => chip(label, label, count));
  const none = tickets.filter((t) => labelsOf(t, group).length === 0).length;
  const chips = none > 0 ? [...labels, chip(null, group === null ? "(no label)" : `(no ${name})`, none)] : labels;
  return { group, name, chips, all: !chips.some((c) => c.pressed) };
}

function keepChosenChips(chips: Map<string | null, LabelChip[]>, row: LabelRow): void {
  row.chips.forEach((chip) => {
    const have = chips.get(row.group) ?? [];
    if (chip.pressed && !have.some((c) => c.choice === chip.choice)) chips.set(row.group, [...have, { ...chip, count: 0 }]);
  });
}

/**
 * The choices with every one of `group`'s row dropped: that row's All chip. The other rows' choices stay.
 * @param chosen the remembered choices
 * @param group the row whose choices are dropped, or null for the row of labels in no group
 */
export const clearedRow = (chosen: ReadonlySet<string>, group: string | null): Set<string> =>
  new Set([...chosen].filter((choice) => choiceGroup(choice) !== group));

/**
 * The group a remembered choice belongs to, or `undefined` for a string that is not a choice.
 * @param choice a remembered choice, as {@link labelChoice} gives it
 */
function choiceGroup(choice: string): string | null | undefined {
  try {
    return groupOfPair(JSON.parse(choice));
  } catch {
    return undefined;
  }
}

function groupOfPair(parsed: unknown): string | null | undefined {
  const isLabelPair = Array.isArray(parsed) && parsed.length === 2 && (parsed[0] === null || typeof parsed[0] === "string");
  return isLabelPair ? parsed[0] : undefined;
}

/**
 * The labels a ticket's row shows as tags: those in a group, by group and then by name. A label in no group is filtered by, but not tagged.
 * @param ticket the ticket whose tags are read
 */
export const groupTags = (ticket: Labelled): ViewLabel[] =>
  (ticket.labels ?? []).filter((label) => label.group !== null).sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "") || a.name.localeCompare(b.name));
