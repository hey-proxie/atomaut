/** A review run that ended needs-human keeps its pull requests in `review`, as `pullsOf` reads them for an outcome that is not a result. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { planned, TICKETS, viewTicket } from "../board-view/view-entries-fixture.ts";
import { type ViewEntry } from "../board-view/view-types-and-filters.ts";
import type { ViewTicket } from "../board-view/view-types-and-filters.types.ts";
import { childrenNote, chosenProject, hasPlan, inProject, isParentTicket, missingPlan, NO_PROJECT, openChildCount, planChoiceOf, planCounts, prioritiesOf, PRIORITY_NAMES, priorityCounts, projectCounts, visibleTickets, workItems } from "../board-view/view-types-and-filters/pick-filters.ts";
import { recall, remember, toggled } from "../board-view/view-types-and-filters/remembered.ts";
import { flatten, groupByStatus, isSelectable, parentKeys, parentTick, ticketCount } from "../board-view/view-types-and-filters/ticket-tree.ts";

const keys = (tickets: readonly ViewTicket[]) => tickets.map((x) => x.key);

/** The keys of the tickets `visibleTickets` keeps of `tickets` under `filter`. */
const shownKeys = (tickets: Parameters<typeof visibleTickets>[0], filter?: Parameters<typeof visibleTickets>[1]) => keys(visibleTickets(tickets, filter));

test("no project chosen shows every ticket; chosen projects show only theirs, several at once, and (no project) is one of them", () => {
  assert.deepEqual(shownKeys(TICKETS), ["NBF-1", "NBF-2", "NBF-3", "NBCA-4", "NBCA-5"]);
  assert.deepEqual(shownKeys(TICKETS, { projects: new Set(["Billing"]) }), ["NBCA-4", "NBCA-5"]);
  assert.deepEqual(shownKeys(TICKETS, { projects: new Set(["Billing", NO_PROJECT]) }), ["NBF-3", "NBCA-4", "NBCA-5"]);
});

test("the search narrows within the chosen projects, matching key, title or project, in any case", () => {
  assert.deepEqual(shownKeys(TICKETS, { projects: new Set(["Visual Explorer - GA"]), search: "  RACKS " }), ["NBF-2"]);
  assert.deepEqual(shownKeys(TICKETS, { search: "nbca" }), ["NBCA-4", "NBCA-5"]);
  assert.deepEqual(shownKeys(TICKETS, { projects: new Set(["Billing"]), search: "racks" }), [], "a search outside the chosen projects finds nothing");
});

/** Matches a plan file, which create-ticket names `<KEY>-0001-plan-<slug>.md`. */
const PLAN = /-plan-[^/]*\.md$/;

const PLANNED = [
  planned(viewTicket("NBF-1", { status: "Backlog", statusOrder: 0, priority: 3, project: "Visual Explorer - GA" }), "NBF-1-0001-plan-fit-to-view.md", "NBF-1-adr-0001-zoom.md"),
  planned(viewTicket("NBF-2", { status: "Backlog", statusOrder: 0, priority: 1, project: "Visual Explorer - GA" }), "NBF-2-adr-0001-explanation.md", "screenshot.png"),
  viewTicket("NBF-3", { status: "Backlog", statusOrder: 0, priority: 0, project: null }),
];

test("a ticket has a plan when a file uploaded to it is named like one, and an ADR, a screenshot or no uploads at all is not one", () => {
  assert.deepEqual(PLANNED.map((x) => hasPlan(x, PLAN)), [true, false, false]);
});

test("the plan filter keeps the tickets with a plan, or those without, within the projects and search, and keeps all without a filter", () => {
  assert.deepEqual(shownKeys(PLANNED, { plan: { pattern: PLAN, choice: "with" } }), ["NBF-1"]);
  assert.deepEqual(shownKeys(PLANNED, { plan: { pattern: PLAN, choice: "without" } }), ["NBF-2", "NBF-3"]);
  assert.deepEqual(shownKeys(PLANNED, { projects: new Set([NO_PROJECT]), plan: { pattern: PLAN, choice: "without" } }), ["NBF-3"]);
  assert.deepEqual(shownKeys(PLANNED), ["NBF-1", "NBF-2", "NBF-3"]);
});

const EPICS = [
  planned(viewTicket("E-1", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), "E-1-0001-plan-epic.md"),
  { ...planned(viewTicket("E-2", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), "E-2-0001-plan-part.md"), parent: "E-1" },
  { ...viewTicket("E-3", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), parent: "E-1" },
  viewTicket("E-4", { status: "Backlog", statusOrder: 0, priority: 2, project: null }),
  { ...viewTicket("E-5", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), parent: "E-4" },
];

test("an epic is never work for a worker: only the tickets under none count, and the filter keeps an epic only for a ticket it keeps under it", () => {
  assert.deepEqual(keys(workItems(EPICS)), ["E-2", "E-3", "E-5"]);
  assert.deepEqual(planCounts(EPICS, PLAN), { with: 1, without: 2 }, "an epic's own plan is not counted");
  assert.deepEqual(shownKeys(EPICS, { plan: { pattern: PLAN, choice: "with" } }), ["E-1", "E-2"], "E-4 has no plan and nothing under it does");
  assert.deepEqual(shownKeys(EPICS, { plan: { pattern: PLAN, choice: "without" } }), ["E-1", "E-3", "E-4", "E-5"],
    "E-1 has a plan but shows for E-3, so E-3 is not torn from its epic");
});

test("chosen priorities show only their tickets, several at once, and No priority is one of them", () => {
  assert.deepEqual(shownKeys(TICKETS, { priorities: new Set([1]) }), ["NBF-2"]);
  assert.deepEqual(shownKeys(TICKETS, { priorities: new Set([1, 0]) }), ["NBF-2", "NBF-3", "NBCA-5"]);
  assert.deepEqual(shownKeys(TICKETS, { priorities: new Set([0]), projects: new Set(["Billing"]) }), ["NBCA-5"], "it narrows the other filters");
  assert.deepEqual(shownKeys(TICKETS, { priorities: new Set() }), keys(TICKETS), "none chosen shows every ticket");
});

test("a priority keeps the epic above a ticket it keeps, whatever the epic's own priority", () => {
  const tree = [viewTicket("P-1", { status: "Backlog", statusOrder: 0, priority: 4, project: null }), { ...viewTicket("P-2", { status: "Backlog", statusOrder: 0, priority: 1, project: null }), parent: "P-1" }, { ...viewTicket("P-3", { status: "Backlog", statusOrder: 0, priority: 3, project: null }), parent: "P-1" }];
  assert.deepEqual(shownKeys(tree, { priorities: new Set([1]) }), ["P-1", "P-2"]);
  assert.deepEqual(shownKeys(tree, { priorities: new Set([4]) }), [], "the epic's own Low is not a ticket of that priority");
});

test("the plan and priority filters are met by one ticket together, so an epic is not kept for two tickets that each meet one", () => {
  const tree = [
    viewTicket("E", { status: "Backlog", statusOrder: 0, priority: 2, project: null }),
    { ...planned(viewTicket("A", { status: "Backlog", statusOrder: 0, priority: 4, project: null }), "A-0001-plan-a.md"), parent: "E" },
    { ...viewTicket("B", { status: "Backlog", statusOrder: 0, priority: 1, project: null }), parent: "E" },
  ];
  assert.deepEqual(shownKeys(tree, { plan: { pattern: PLAN, choice: "with" }, priorities: new Set([1]) }), []);
  assert.deepEqual(shownKeys(tree, { plan: { pattern: PLAN, choice: "without" }, priorities: new Set([1]) }), ["E", "B"]);
});

test("the priority chips count the tickets a worker can be given, most urgent first and none last, and leave out a priority no ticket has", () => {
  assert.deepEqual(priorityCounts(TICKETS), [[1, 1], [2, 1], [3, 1], [0, 2]]);
  assert.deepEqual(priorityCounts([viewTicket("P-1", { status: "Backlog", statusOrder: 0, priority: 4, project: null }), { ...viewTicket("P-2", { status: "Backlog", statusOrder: 0, priority: 1, project: null }), parent: "P-1" }]), [[1, 1]], "an epic is not counted");
  assert.deepEqual([1, 2, 3, 4, 0].map((p) => PRIORITY_NAMES[p]), ["Urgent", "High", "Medium", "Low", "No priority"]);
});

test("the remembered priority filter reads back as numbers, and anything that is not a priority is dropped", () => {
  assert.deepEqual([...prioritiesOf(new Set(["1", "0", "9", "high", "", " "]))], [1, 0]);
});

test("the plan chips count the tickets with a plan and those without", () => {
  assert.deepEqual(planCounts(PLANNED, PLAN), { with: 1, without: 2 });
});

test("only a remembered with or without is a plan filter; anything else the browser holds is every ticket", () => {
  assert.equal(planChoiceOf(new Set(["with"])), "with");
  assert.equal(planChoiceOf(new Set(["without"])), "without");
  assert.equal(planChoiceOf(new Set(["null"])), null);
  assert.equal(planChoiceOf(new Set()), null);
});

test("a ticket with no plan says so, and says when its parent's plan is what a worker reads instead", () => {
  const epic = planned(viewTicket("NBF-10", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), "NBF-10-0001-plan-epic.md");
  const bare = { ...viewTicket("NBF-11", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), parent: "NBF-10" };
  const orphan = { ...viewTicket("NBF-12", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), parent: "NBF-3" };
  const known = [...PLANNED, epic, bare, orphan];
  assert.equal(missingPlan(PLANNED[0], PLAN, known), null, "it has its own");
  assert.deepEqual(missingPlan(bare, PLAN, known), { note: "No plan of its own. A worker reads its parent NBF-10's plan.", covered: true });
  assert.deepEqual(missingPlan(orphan, PLAN, known), { note: "No plan attached. Attach one before a worker starts this.", covered: false },
    "a parent with no plan covers nothing");
  assert.equal(missingPlan({ ...bare, parent: "NBF-99" }, PLAN, known)?.covered, false, "nor does a parent the board does not know");
});

test("project chips count their tickets, most first, then by name", () => {
  assert.deepEqual(projectCounts(TICKETS), [["Billing", 2], ["Visual Explorer - GA", 2], [NO_PROJECT, 1]]);
});

test("A11-123: the project shown is the remembered one while the list holds it, else the first project of the sidebar, else none", () => {
  const counts = projectCounts(TICKETS);
  assert.equal(chosenProject(counts, "Billing"), "Billing", "remembered and listed");
  assert.equal(chosenProject(counts, "Gone"), "Billing", "remembered but no open ticket is left in it: the first project");
  assert.equal(chosenProject(counts, null), "Billing", "nothing remembered: the first project, most tickets first");
  assert.equal(chosenProject([], "Billing"), null, "nothing listed: no project");
  assert.equal(chosenProject([], null), null);
});

test("A11-123: a project's tickets are those of its name, and none when no project is chosen", () => {
  assert.deepEqual(inProject(TICKETS, "Billing").map((x) => x.key), TICKETS.filter((x) => x.project === "Billing").map((x) => x.key));
  assert.deepEqual(inProject(TICKETS, NO_PROJECT).map((x) => x.key), TICKETS.filter((x) => x.project === null).map((x) => x.key), "a ticket with no project is in (no project)");
  assert.deepEqual(inProject(TICKETS, null), []);
});

test("A11-123: a priority chosen keeps its chip at 0 when no ticket a worker can be given has it, and the others stay as they were", () => {
  assert.deepEqual(priorityCounts(TICKETS, new Set([4])), [[1, 1], [2, 1], [3, 1], [4, 0], [0, 2]], "no ticket is Low, but the chosen Low reads 0 in its place");
  assert.deepEqual(priorityCounts(TICKETS, new Set([1])), priorityCounts(TICKETS), "a chosen priority that has tickets is as it was");
});

test("groups follow the workflow's order, and within a group urgent comes first and no priority last", () => {
  const groups = groupByStatus(TICKETS);
  assert.deepEqual(groups.map(([status]) => status), ["Backlog", "Todo", "In Progress"]);
  assert.deepEqual(keys(flatten(groups[0][1])), ["NBF-2", "NBF-1", "NBF-3"], "priority 1 (urgent) before 3 (medium) before 0 (none)");
});

test("a ticket sits under its shown parent whatever its own status, and one whose parent is not shown stands in its own status", () => {
  const nested = [
    { ...viewTicket("NBF-1917", { status: "In Progress", statusOrder: 2, priority: 2, project: null, title: "Lint rules across the fleet" }), parent: null },
    { ...viewTicket("NBF-1936", { status: "Todo", statusOrder: 1, priority: 2, project: null, title: "Shared config" }), parent: "NBF-1917" },
    { ...viewTicket("NBF-1999", { status: "Backlog", statusOrder: 0, priority: 2, project: null, title: "A part of a part" }), parent: "NBF-1936" },
    { ...viewTicket("VE-65", { status: "Backlog", statusOrder: 0, priority: 1, project: null, title: "Visual Explorer" }), parent: "NBF-1917" },
    { ...viewTicket("VAL-11", { status: "Backlog", statusOrder: 0, priority: 2, project: null, title: "Validation" }), parent: "NBF-1000" },
  ];
  const groups = groupByStatus(nested);
  assert.deepEqual(groups.map(([status, nodes]) => [status, nodes.map((n) => n.ticket.key)]), [["Backlog", ["VAL-11"]], ["In Progress", ["NBF-1917"]]],
    "only the tickets with no shown parent head a status");
  const [epic] = groups[1][1];
  assert.deepEqual(epic.children.map((n) => n.ticket.key), ["VE-65", "NBF-1936"], "children in the workflow's order, then by priority");
  assert.deepEqual(epic.children[1].children.map((n) => n.ticket.key), ["NBF-1999"], "a grandchild sits under its own parent");
  assert.deepEqual(keys(flatten(groups[1][1])), ["VE-65", "NBF-1999"], "a parent, at any depth, is not picked: the tickets under it are");
});

test("a tree counts every ticket in it and names every parent, at any depth", () => {
  const nested = [
    { ...viewTicket("NBF-1917", { status: "In Progress", statusOrder: 2, priority: 2, project: null }), parent: null },
    { ...viewTicket("NBF-1936", { status: "Todo", statusOrder: 1, priority: 2, project: null }), parent: "NBF-1917" },
    { ...viewTicket("NBF-1999", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), parent: "NBF-1936" },
    { ...viewTicket("VE-65", { status: "Backlog", statusOrder: 0, priority: 1, project: null }), parent: "NBF-1917" },
    { ...viewTicket("NBF-1", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), parent: null },
  ];
  const heads = groupByStatus(nested).flatMap(([, nodes]) => nodes);
  assert.equal(ticketCount(heads), 5);
  const topLevelNode = present(heads.find((n) => n.ticket.key === "NBF-1917"), "the top-level node of NBF-1917");
  assert.equal(ticketCount(topLevelNode.children), 3, "the tickets under the epic, a grandchild among them");
  assert.deepEqual(parentKeys(heads), ["NBF-1917", "NBF-1936"], "a ticket with nothing under it is no parent");
});

test("a parent's checkbox takes the tickets under it that can still be picked, ticked when all are selected and part ticked when some are", () => {
  const nested = [
    { ...viewTicket("NBF-1917", { status: "In Progress", statusOrder: 2, priority: 2, project: null }), parent: null },
    { ...viewTicket("NBF-1936", { status: "Todo", statusOrder: 1, priority: 2, project: null }), parent: "NBF-1917" },
    { ...viewTicket("NBF-1999", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), parent: "NBF-1936" },
    { ...viewTicket("VE-65", { status: "Backlog", statusOrder: 0, priority: 1, project: null }), parent: "NBF-1917" },
    { ...viewTicket("VE-66", { status: "Backlog", statusOrder: 0, priority: 1, project: null }), parent: "NBF-1917" },
  ];
  const [[, [epic]]] = groupByStatus(nested);
  const queued: ViewEntry[] = [{ ticket: { key: "VE-66" }, phase: "queued" }];
  assert.deepEqual(parentTick(epic, new Set(), queued), { keys: ["VE-65", "NBF-1999"], checked: false, indeterminate: false },
    "a grandchild is under it, and a ticket on the queue already is not");
  assert.deepEqual(parentTick(epic, new Set(["VE-65"]), queued), { keys: ["VE-65", "NBF-1999"], checked: false, indeterminate: true });
  assert.deepEqual(parentTick(epic, new Set(["VE-65", "NBF-1999"]), queued), { keys: ["VE-65", "NBF-1999"], checked: true, indeterminate: false });
  const allQueued: ViewEntry[] = ["VE-65", "VE-66", "NBF-1999"].map((key) => ({ ticket: { key }, phase: "queued" }));
  assert.deepEqual(parentTick(epic, new Set(), allQueued), { keys: [], checked: false, indeterminate: false }, "nothing left to pick");
});

test("a parent that is not the person's heads its shown children in its own status, and is not one of the person's tickets", () => {
  const mine = [
    { ...viewTicket("VE-65", { status: "Backlog", statusOrder: 0, priority: 1, project: null }), parent: "NBF-1917" },
    { ...viewTicket("NBF-1936", { status: "In Progress", statusOrder: 2, priority: 2, project: null }), parent: "NBF-1917" },
    { ...viewTicket("NBF-1", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), parent: null },
  ];
  const parents = [
    { ...viewTicket("NBF-1917", { status: "Todo", statusOrder: 1, priority: 2, project: null, title: "Lint rules across the fleet" }), parent: null },
    { ...viewTicket("NBF-1000", { status: "Todo", statusOrder: 1, priority: 2, project: null, title: "No shown child" }), parent: null },
  ];
  const groups = groupByStatus(mine, parents);
  assert.deepEqual(groups.map(([status, nodes]) => [status, nodes.map((n) => `${n.ticket.key}${n.context ? " (context)" : ""}`)]),
    [["Backlog", ["NBF-1"]], ["Todo", ["NBF-1917 (context)"]]], "a parent with no shown child is left out");
  assert.deepEqual(groups[1][1][0].children.map((n) => n.ticket.key), ["VE-65", "NBF-1936"]);
  assert.deepEqual(keys(flatten(groups[1][1])), ["VE-65", "NBF-1936"], "the context parent cannot be picked");
  assert.deepEqual(groupByStatus(mine, [{ ...viewTicket("NBF-1", { status: "Backlog", statusOrder: 0, priority: 2, project: null }), parent: null }]).flatMap(([, nodes]) => nodes.filter((n) => n.context)), [],
    "a parent that is the person's own is never a context node");
});

test("A11-144: a ticket another instance holds, shown with its state, cannot be selected", () => {
  assert.equal(isSelectable({ ...TICKETS[1], taken: "In Progress" }, []), false);
  assert.equal(isSelectable(TICKETS[1], []), true);
});

test("a ticket already on the queue cannot be selected again", () => {
  assert.equal(isSelectable(TICKETS[0], [{ ticket: { key: "NBF-1" }, phase: "queued" }]), false);
  assert.equal(isSelectable(TICKETS[1], [{ ticket: { key: "NBF-1" }, phase: "queued" }]), true);
});

test("A11-76: a ticket the tracker says has open sub-issues is a parent: not selectable, not work, and counted; with none open it is ordinary again", () => {
  const epic = { ...TICKETS[0], children: ["NBF-2", "NBF-3"] };
  const settled = { ...TICKETS[0], children: [] };
  assert.equal(isParentTicket(epic), true);
  assert.equal(openChildCount(epic), 2);
  assert.equal(childrenNote(epic), "Parent · 2 open sub-issues");
  assert.equal(childrenNote({ ...epic, children: ["NBF-2"] }), "Parent · 1 open sub-issue");
  assert.equal(isSelectable(epic, []), false, "never picked, even with none of its sub-issues in the list");
  assert.deepEqual(workItems([epic, TICKETS[1]]).map((x) => x.key), [TICKETS[1].key]);
  assert.equal(isParentTicket(settled), false);
  assert.equal(isSelectable(settled, []), true);
  assert.equal(isParentTicket(TICKETS[1]), false, "a ticket read without sub-issues is ordinary");
});

test("toggling adds or removes a value and leaves the old set alone", () => {
  const before = new Set(["Backlog"]);
  assert.deepEqual([...toggled(before, "Todo")], ["Backlog", "Todo"]);
  assert.deepEqual([...toggled(before, "Backlog")], []);
  assert.deepEqual([...before], ["Backlog"]);
});

test("open sections and chosen projects are remembered, and a browser that refuses storage or holds junk gets the defaults", () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (name: string) => kept.get(name) ?? null, setItem: (name: string, value: string) => { kept.set(name, value); } };
  remember(storage, "ticket-mode.open", new Set(["Backlog", "Todo"]));
  assert.deepEqual([...recall(storage, "ticket-mode.open")], ["Backlog", "Todo"]);
  const refusing = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("QuotaExceeded"); } };
  assert.deepEqual([...recall(refusing, "x")], []);
  assert.doesNotThrow(() => remember(refusing, "x", new Set(["a"])));
  assert.deepEqual([...recall({ getItem: () => "{not json", setItem: () => {} }, "x")], []);
  assert.deepEqual([...recall(null, "x")], [], "no storage at all");
});
