// @ts-check
/**
 * The Pick list's filters: by project, search words, plan and priority, with what each filter counts.
 */
import type { MissingPlanNote, PickFilter, PlanChoice, PlanCounts, TicketPredicate, ViewTicket } from "../view-types-and-filters.types.ts";

/** The project a ticket with no project falls under. */
export const NO_PROJECT = "(no project)";

export const projectOf = (ticket: Pick<ViewTicket, "project">): string => ticket.project ?? NO_PROJECT;

/**
 * A ticket has a plan when a file uploaded to it has a name `plan` matches: the host file's `tickets.plan`. A ticket whose uploads were not read
 * has none, so a source that does not read them leaves every ticket unplanned.
 * @param ticket the ticket whose uploaded file names are read
 * @param plan the pattern a plan's file name matches
 */
export const hasPlan = (ticket: ViewTicket, plan: RegExp): boolean => (ticket.uploads ?? []).some((name) => plan.test(name));

/**
 * The plan filter remembered in the browser, or null, meaning every ticket, for anything else it holds.
 * @param remembered the choices the browser saved for the plan filter
 */
export function planChoiceOf(remembered: ReadonlySet<string>): PlanChoice | null {
  const [choice] = remembered;
  return choice === "with" || choice === "without" ? choice : null;
}

/**
 * How many open sub-issues the tracker says the ticket has, whether or not any of them is in the list.
 * @param ticket the ticket whose open sub-issues are counted
 */
export const openChildCount = (ticket: ViewTicket): number => ticket.children?.length ?? 0;

/**
 * A ticket the tracker says has open sub-issues: an epic, with nothing of its own to build. It is never queued itself, so it has no checkbox of
 * its own, and the board offers {@link QUEUE_CHILDREN} instead. Its sub-issues need not be in the list: an epic assigned to the person whose
 * parts are someone else's, or another team's, is still an epic, and a worker given one ends in Needs you with nothing to do (A11-76). One whose
 * sub-issues are all done or canceled has none open, and is an ordinary ticket again.
 * @param ticket the ticket to test
 */
export const isParentTicket = (ticket: ViewTicket): boolean => openChildCount(ticket) > 0;

/** The button a parent offers in place of queueing it, and what it does. */
export const QUEUE_CHILDREN = "Queue its children";

export const QUEUE_CHILDREN_TITLE = "Queue this ticket's open sub-issues, in the order their blocking relations give, or by identifier where they give none";

/**
 * What a parent's row says of its open sub-issues. PURE.
 * @param ticket the parent ticket whose row is written
 */
export const childrenNote = (ticket: ViewTicket): string => {
  const openCount = openChildCount(ticket);
  return `Parent · ${openCount} open sub-issue${openCount === 1 ? "" : "s"}`;
};

/**
 * The tickets to show: in one of the chosen projects, matching every search word, and, for the plan and priority filters, the tickets that meet
 * both, with the epics above them. Both are judged on one ticket, so an epic is kept only for a ticket under it that meets both.
 * @param tickets the tickets to filter
 * @param filter the choices to show by: projects, search, plan and priorities
 * @param filter.projects the projects to keep, or none for every project
 * @param filter.search the words each ticket must contain, or none for every ticket
 * @param filter.plan the plan filter in force, or left out to keep every ticket
 * @param filter.priorities the priorities to keep, or none to keep every priority
 */
export function visibleTickets<T extends ViewTicket>(tickets: readonly T[], { projects = new Set(), search = "", plan, priorities = new Set() }: PickFilter = {}): T[] {
  const words = search.trim().toLowerCase();
  const kept = plan === undefined && priorities.size === 0 ? null : keptWithAncestors(tickets, (t) =>
    (plan === undefined || hasPlan(t, plan.pattern) === (plan.choice === "with")) && (priorities.size === 0 || priorities.has(t.priority)));
  return tickets.filter((t) => (projects.size === 0 || projects.has(projectOf(t)))
    && (words === "" || `${t.key} ${t.title} ${t.project ?? ""}`.toLowerCase().includes(words))
    && (kept === null || kept.has(t.key)));
}

/**
 * The keys of each ticket a worker can be given that `keep` is true for, and of every ticket above it, so it still shows under its epic. An epic
 * is kept only for what it holds: what `keep` says of the epic itself does not decide it.
 * @param tickets every ticket the board holds
 * @param shouldKeep says whether a ticket is kept on its own merits
 */
function keptWithAncestors(tickets: readonly ViewTicket[], shouldKeep: TicketPredicate): Set<string> {
  const kept = new Set(workItems(tickets).filter(shouldKeep).map((t) => t.key));
  const byKey = new Map(tickets.map((t) => [t.key, t]));
  const snapshot = [...kept];
  for (const key of snapshot) {
    for (let above = byKey.get(key)?.parent; above && byKey.has(above) && !kept.has(above); above = byKey.get(above)?.parent) kept.add(above);
  }
  return kept;
}

/**
 * The tickets a worker can be given: every one that no other ticket sits under, and none the tracker says has open sub-issues. An epic is not work for a worker.
 * @param tickets every ticket the board holds
 */
export function workItems<T extends ViewTicket>(tickets: readonly T[]): T[] {
  const parents = new Set(tickets.flatMap((t) => (t.parent ? [t.parent] : [])));
  return tickets.filter((t) => !parents.has(t.key) && !isParentTicket(t));
}

/** The tracker's priorities, most urgent first and none last, by number and by the name Linear gives each: 1 is the most urgent, and 0 is none. */
const PRIORITIES: readonly (readonly [number, string])[] = [[1, "Urgent"], [2, "High"], [3, "Medium"], [4, "Low"], [0, "No priority"]];

export const PRIORITY_NAMES: Readonly<Record<number, string>> = Object.fromEntries(PRIORITIES);

const PRIORITY_ORDER = PRIORITIES.map(([priority]) => priority);

/**
 * Each priority that a ticket a worker can be given has, most urgent first and none last, with how many have it. A chosen priority is kept, at 0,
 * when none of these tickets has it, so a choice made in one project still reads on the next.
 * @param tickets every ticket the board holds
 * @param chosen the priorities the person chose, which stay listed at 0
 */
export function priorityCounts(tickets: readonly ViewTicket[], chosen: ReadonlySet<number> = new Set()): [number, number][] {
  const work = workItems(tickets);
  return PRIORITY_ORDER.map((p): [number, number] => [p, work.filter((t) => t.priority === p).length]).filter(([p, n]) => n > 0 || chosen.has(p));
}

/**
 * The priority filter remembered in the browser, as numbers, dropping anything that is not a priority.
 * @param remembered the values the browser saved for the priority filter
 */
export const prioritiesOf = (remembered: ReadonlySet<string>): Set<number> =>
  new Set([...remembered].filter((value) => /^\d$/.test(value)).map(Number).filter((p) => PRIORITY_ORDER.includes(p)));

/**
 * How many of the tickets a worker can be given have a plan of their own, and how many have none.
 * @param tickets every ticket the board holds
 * @param plan the pattern a plan's file name matches
 */
export function planCounts(tickets: readonly ViewTicket[], plan: RegExp): PlanCounts {
  const work = workItems(tickets);
  const planned = work.filter((t) => hasPlan(t, plan)).length;
  return { with: planned, without: work.length - planned };
}

/**
 * What the board says about a ticket with no plan of its own, and whether its parent's plan covers it: a worker is briefed with its parent's
 * plan as well as its own. Null when the ticket has a plan. `tickets` is every ticket the board knows, parents included.
 * @param ticket the ticket to check
 * @param plan the pattern a plan's file name matches
 * @param tickets every ticket the board knows, parents included
 */
export function missingPlan(ticket: ViewTicket, plan: RegExp, tickets: readonly ViewTicket[]): MissingPlanNote | null {
  if (hasPlan(ticket, plan)) return null;
  const parent = tickets.find((t) => t.key === ticket.parent);
  if (parent !== undefined && hasPlan(parent, plan)) return { note: `No plan of its own. A worker reads its parent ${parent.key}'s plan.`, covered: true };
  return { note: "No plan attached. Attach one before a worker starts this.", covered: false };
}

/**
 * Each project and how many tickets it holds, most first, then by name.
 * @param tickets every ticket the board holds
 */
export function projectCounts(tickets: readonly ViewTicket[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const t of tickets) counts.set(projectOf(t), (counts.get(projectOf(t)) ?? 0) + 1);
  return [...counts].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/**
 * The project the Pick list shows: the remembered one while `counts` (the projects the list holds, as `projectCounts` gives them) names it, else the
 * first of them, or null when it holds none. The fallback is not a choice to remember: only a click on a project saves one.
 * @param counts the projects the list holds, with their ticket counts
 * @param remembered the project the browser saved, or null
 */
export function chosenProject(counts: readonly (readonly [string, number])[], remembered: string | null): string | null {
  if (remembered !== null && counts.some(([name]) => name === remembered)) return remembered;
  return counts[0]?.[0] ?? null;
}

/**
 * The tickets of one project, by {@link projectOf}: none when no project is chosen.
 * @param tickets the tickets to filter
 * @param project the project's name, or null when none is chosen
 */
export const inProject = <T extends ViewTicket>(tickets: readonly T[], project: string | null): T[] =>
  tickets.filter((t) => project !== null && projectOf(t) === project);
