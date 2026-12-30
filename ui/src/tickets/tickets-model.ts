/**
 * The rules (today's, from `ui.html`'s Pick tab) are imported from `board-view.ts`, `assignee-filter.ts` and `label-filters.ts`, never restated here.
 */
import { batchChoice, isDefaultBatch, unplannedCount } from "../../../src/ticket-mode/board-view/pull-status-and-notes/pick-and-queue-labels.ts";
import type { PlanChoice } from "../../../src/ticket-mode/board-view/view-types-and-filters.types.ts";
import { planCounts, PRIORITY_NAMES, priorityCounts, visibleTickets } from "../../../src/ticket-mode/board-view/view-types-and-filters/pick-filters.ts";
import { flatten, groupByStatus, isSelectable, parentKeys } from "../../../src/ticket-mode/board-view/view-types-and-filters/ticket-tree.ts";
import { isInScope, scopeChips, scopeEmptyText, scopeToRead, scopeWord, YOU } from "../../../src/ticket-mode/ticket-picking/assignee-filter.ts";
import type { ScopeChip } from "../../../src/ticket-mode/ticket-picking/assignee-filter.types.ts";
import { clearedRow, labelRows, withLabels } from "../../../src/ticket-mode/ticket-picking/label-filters.ts";
import type { LabelRow } from "../../../src/ticket-mode/ticket-picking/label-filters.types.ts";
import type { ConfigView, QueueView, TicketView } from "../api/types.ts";
import { ticketsOfGoal } from "../shell/shell-model.ts";
import type { BatchChoice, EmptyPanel, Menu, MenuGroup, MenuItem, QueueOptions, Section, Segment, SegmentSource, ShownTicketsOptions } from "./tickets-model.types.ts";

/** The label group the sidebar's Goals choose, which the label filters leave out. */
export const GOAL_GROUP = "Goal";

/** The words a segment of the Assignee group reads for the signed-in person's own tickets, as the boards word it. */
export const MINE = "Mine";

/**
 * The pattern a plan's name matches, or null when the board looks for none.
 * @param config the instance's config, or null while it is read
 */
export const planPatternOf = (config: ConfigView | null): RegExp | null => (config?.plan ? new RegExp(config.plan) : null);

/**
 * The label choices that are the page's to apply: a choice of the `Goal` group is the sidebar's, and no control here shows it. PURE.
 * @param chosen the label choices the person made
 */
export const labelChoicesOf = (chosen: ReadonlySet<string>): Set<string> => clearedRow(chosen, GOAL_GROUP);

/**
 * The tickets the filters keep, of the chosen project in the chosen scope. The search, the priorities and the plan are `visibleTickets`' (which keeps an epic above a ticket that
 * meets them), the labels are `withLabels`' over the project's label rows and the wider list's, and the goal is the sidebar's. PURE.
 * @param projectTickets the chosen project's tickets in the chosen scope
 * @param universe the wider list of tickets the labels are counted over
 * @param options what the person chose to narrow the list by, and the plan pattern
 * @param options.filters what the person chose to narrow the list by
 * @param options.plan the plan pattern, or null when the board looks for none
 */
export function shownTickets(projectTickets: readonly TicketView[], universe: readonly TicketView[], { filters, plan }: ShownTicketsOptions): TicketView[] {
  const planFilter = plan === null || filters.plan === null ? undefined : { pattern: plan, choice: filters.plan };
  const kept = visibleTickets(ticketsOfGoal(projectTickets, filters.goal), { search: filters.search, plan: planFilter, priorities: filters.priorities });
  return withLabels(kept, labelChoicesOf(filters.labels), { listed: projectTickets, universe });
}

/**
 * The sections: one per status the project has tickets in, in the Pick list's order, each with the tickets the filters keep (none is a section that reads "No tickets match this
 * filter") and the number the project holds in it. A status only the filtered tickets have, which a ticket whose parent the filters dropped can make, follows them. PURE.
 * @param all every ticket the project holds
 * @param kept the tickets the filters keep
 * @param context the parent tickets the trees can attach to
 */
export function sectionsOf(all: readonly TicketView[], kept: readonly TicketView[], context: readonly TicketView[]): Section[] {
  const keptByStatus = new Map(groupByStatus(kept, context));
  const held = groupByStatus(all, context);
  const statuses = [...held.map(([status]) => status), ...keptByStatus.keys().filter((status) => held.every(([other]) => other !== status))];
  return statuses.map((status) => {
    const nodes = keptByStatus.get(status) ?? [];
    const shown = flatten(nodes).length;
    return { status, nodes, shown, total: Math.max(shown, flatten(held.find(([other]) => other === status)?.[1] ?? []).length) };
  });
}

/**
 * The tickets a person can pick in a section: shown, and not a parent, not held, not taken, and not on the queue already. PURE.
 * @param section one section of the list
 * @param queue the queue the page holds, or null before it is read
 */
export const pickableIn = (section: Section, queue: QueueView | null): TicketView[] => flatten(section.nodes).filter((ticket) => isSelectable(ticket, queue?.entries ?? []));

/**
 * The key of every parent in the sections, at any depth. PURE.
 * @param sections the sections to list the parents of
 */
export const parentsOf = (sections: readonly Section[]): string[] => sections.flatMap((section) => parentKeys(section.nodes));

/**
 * Whether every section is open and every parent in them, which is when the header's button reads "Collapse all". PURE.
 * @param sections the sections of the list
 * @param open the statuses whose section is open
 * @param openParents the parent tickets whose trees are open
 */
export const isEverythingOpen = (sections: readonly Section[], open: ReadonlySet<string>, openParents: ReadonlySet<string>): boolean =>
  sections.length > 0 && sections.every(({ status }) => open.has(status)) && parentsOf(sections).every((key) => openParents.has(key));

/**
 * The scope chips `assignee-filter.ts` makes, for the signed-in person's own tickets, other people and the rest. PURE.
 * @param source the segment source
 * @param source.ofProject the chosen project's tickets whatever the scope
 * @param source.all every ticket the page holds
 * @param source.scope the chosen scope
 * @param source.config the instance's config
 * @param source.held the tickets held on the instance, when it reads them
 */
export const chipsOf = ({ ofProject, all, scope, config, held }: SegmentSource): ScopeChip[] => scopeChips(ofProject, scope, { viewer: config.viewer ?? null, held: held ?? undefined, universe: all });

/**
 * Whether the page holds the tickets of `scope`: on an instance that reads scopes on demand, a scope not read yet has no count to show. PURE.
 * @param scope the scope to check
 * @param config the instance's config
 * @param scopesRead the scopes already read
 */
const isCounted = (scope: string, config: ConfigView, scopesRead: ReadonlySet<string>): boolean => config.scopes !== true || scopeToRead(scope, scopesRead) === null;

/**
 * The Assignee group's segments, in order: Mine, then Anyone, Unassigned and each other person by name; only the pressed one has its count. PURE.
 * @param source what the segments are made from
 */
export function segmentsOf(source: SegmentSource): Segment[] {
  const { ofProject, config, scopesRead } = source;
  return chipsOf(source).map(({ scope, text, pressed }) => ({
    scope, pressed, text: scope === YOU ? MINE : text,
    count: pressed && isCounted(scope, config, scopesRead) ? ofProject.filter((ticket) => isInScope(ticket, scope, config.viewer ?? null)).length : undefined,
  }));
}

/**
 * The header's count: how many tickets the project holds in the scope, and what they are. PURE.
 * @param tickets how many tickets the project holds in the scope
 * @param source what the scope's tickets are made from
 */
export const countText = (tickets: number, source: SegmentSource): string => `${tickets} ${scopeWords(source)}`;

/**
 * What the tickets in the scope are called: "assigned to you", "unassigned", "assigned to <name>", or what the instance calls them all ("open"). An instance that names no assignees words it as it always has. PURE.
 * @param source what the scope's tickets are made from
 */
export function scopeWords(source: SegmentSource): string {
  const { config, scope } = source;
  return config.viewer === undefined ? (config.pick ?? "assigned to you") : scopeWord(scope, chipsOf(source), config.pickOpen ?? "open");
}

/** The words under the board's empty title, for the signed-in person's own tickets. */
export const NOTHING_ASSIGNED_TEXT = "Describe what you need and the ticket writer will file it. Or look at tickets assigned to anyone, or to no one.";

/** What the instance says when it lists no ticket at all and has not said why, which `ui.html` says the same. */
export const NO_TICKETS_TEXT = "No open tickets to list.";

/**
 * What the page says when the chosen scope holds no ticket. The board draws it for the signed-in person's own tickets, with its sentence and buttons. An instance that lists no ticket at
 * all says why in its own words (`instanceText`, from `/api/pick`), and another scope that holds none says whose it asked for and where the others are (`scopeEmptyText`); neither has
 * buttons. The title is "Nothing is" and what the tickets are called. PURE.
 * @param source what the scope's tickets are made from
 * @param instanceText the instance's own words for an empty list, or null while they are read
 */
export function emptyPanelOf(source: SegmentSource, instanceText: string | null): EmptyPanel {
  const title = `Nothing is ${scopeWords(source)}`;
  if (source.all.length === 0) return { title, text: instanceText, offersActions: false };
  const viewer = source.config.viewer ?? null;
  if (viewer !== null && source.scope === YOU) return { title, text: NOTHING_ASSIGNED_TEXT, offersActions: true };
  return { title, text: scopeEmptyText(source.scope, viewer) ?? NO_TICKETS_TEXT, offersActions: false };
}

/** The id of a menu's "All" item, which clears the filter. */
export const ALL_ITEM = "all";

const buttonName = (name: string, chosen: readonly string[]): string => (chosen.length === 0 ? name : `${name}: ${chosen.join(", ")}`);

/**
 * The Priority menu: All priorities, then each priority a ticket a worker can be given has, most urgent first, with how many; a chosen one with none reads 0. PURE.
 * @param projectTickets the chosen project's tickets
 * @param chosen the priorities the person chose
 */
export function priorityMenu(projectTickets: readonly TicketView[], chosen: ReadonlySet<number>): Menu {
  const items = priorityCounts(projectTickets, chosen).map(([priority, count]): MenuItem => ({ id: String(priority), text: PRIORITY_NAMES[priority], count, chosen: chosen.has(priority) }));
  const names = items.filter((item) => item.chosen).map((item) => item.text);
  return { id: "priority", label: "Priority", name: buttonName("Priority", names), multiple: true, items: [{ id: ALL_ITEM, text: "All priorities", chosen: chosen.size === 0 }, ...items] };
}

const PLAN_CHOICES: readonly (readonly [PlanChoice, string])[] = [["with", "With a plan"], ["without", "Without a plan"]];

/**
 * The Plan menu: All, With a plan and Without a plan, with how many tickets a worker can be given have a plan of their own. Null on a machine that names no plan pattern. PURE.
 * @param projectTickets the chosen project's tickets
 * @param pattern the plan pattern, or null when the machine names none
 * @param chosen the plan choice, or null for All
 */
export function planMenu(projectTickets: readonly TicketView[], pattern: RegExp | null, chosen: PlanChoice | null): Menu | null {
  if (pattern === null) return null;
  const counts = planCounts(projectTickets, pattern);
  const items = PLAN_CHOICES.map(([id, text]): MenuItem => ({ id, text, count: counts[id], chosen: chosen === id }));
  const names = items.filter((item) => item.chosen).map((item) => item.text);
  return { id: "plan", label: "Plan", name: buttonName("Plan", names), multiple: false, items: [{ id: ALL_ITEM, text: "All", chosen: chosen === null }, ...items] };
}

/**
 * A label menu's id: `labels:` then its group as JSON, which `groupOfMenu` reads back, so the labels in no group (`null`) stay apart from a group named "null".
 * @param row the label row the menu is made from
 */
export const labelMenuId = (row: LabelRow): string => `labels:${JSON.stringify(row.group)}`;

/**
 * One menu for each label group among the project's tickets except Goal, named after its group (the labels in no group are "Labels"). A chosen label that only the wider list has is kept, at 0. PURE.
 * @param projectTickets the chosen project's tickets
 * @param universe the wider list of tickets the labels are counted over
 * @param chosen the label choices the person made
 */
export function labelMenus(projectTickets: readonly TicketView[], universe: readonly TicketView[], chosen: ReadonlySet<string>): Menu[] {
  return labelRows(projectTickets, labelChoicesOf(chosen), universe)
    .filter((row) => row.group !== GOAL_GROUP)
    .map((row): Menu => {
      const items = row.chips.map((chip): MenuItem => ({ id: chip.choice, text: chip.text, count: chip.count, chosen: chip.pressed }));
      const names = items.filter((item) => item.chosen).map((item) => item.text);
      return { id: labelMenuId(row), label: row.name, name: buttonName(row.name, names), multiple: true, items: [{ id: ALL_ITEM, text: "All", chosen: row.all }, ...items] };
    });
}

/**
 * The group of the label row a menu was made from, to clear that row: `{ group: null }` for the labels in no group, and `undefined` for a menu that is not a label menu. PURE.
 * @param id the menu's id, as `labelMenuId` made it
 */
export function groupOfMenu(id: string): MenuGroup | undefined {
  if (!id.startsWith("labels:")) return undefined;
  const group: unknown = JSON.parse(id.slice("labels:".length));
  return { group: typeof group === "string" ? group : null };
}

/**
 * The queue options for `selected` tickets. Plan first is offered while a selected ticket has no plan of its own and the machine plans (`unplannedCount`), and the batch is planned when
 * it is offered and ticked. The Custom pill shows when the model or effort is not the default, or Plan first is offered and unticked. PURE.
 * @param config the instance's config
 * @param selected the selected tickets
 * @param choice what the person chose for the next batch
 * @param choice.override the model and effort parts that differ from the default
 * @param choice.planFirst whether Plan first is ticked
 */
export function queueOptionsOf(config: ConfigView, selected: readonly TicketView[], { override, planFirst }: BatchChoice): QueueOptions {
  const pattern = planPatternOf(config);
  const isPlanOffered = config.planner === true && pattern !== null && unplannedCount(selected, pattern) > 0;
  const { model, effort } = batchChoice(config.choice, override);
  const isCustom = !isDefaultBatch(override) || (isPlanOffered && !planFirst);
  const planWords = isPlanOffered ? (planFirst ? "Plan first · " : "No plan · ") : "";
  return { planOffered: isPlanOffered, batch: { model, effort, plan: isPlanOffered && planFirst }, custom: isCustom, customLabel: `${planWords}${model}/${effort}` };
}
