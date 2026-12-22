// no-token: gh -- pure functions, and a fake storage
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NO_PROJECT, RUN_STATUSES, flatten, groupByStatus, parentKeys, parentTick, ticketCount,
  projectCounts, chosenProject, inProject, recall, remember, selectable, toggled, PRIORITY_NAMES,
  hasPlan, missingPlan, planChoiceOf, planCounts, priorityCounts, prioritiesOf, visibleTickets,
  workItems, childrenNote, isParentTicket, openChildCount, type ViewEntry,
} from "./board-view/view-types-and-filters.ts";
import {
  queueLabel, batchChoice, batchNote, batchOverride, isDefaultBatch, workersLabel, runActions,
  runStatus, runsShown, statusCounts, waitsOn, isWatched, publishable,
} from "./board-view/pull-status-and-notes.ts";
import { settledByPulls } from "./board-view/pull-settled.ts";
import { isPullReadyToMerge, isReadyToMerge, mergeWaitLine } from "./board-view/pull-readiness.ts";
import { checkNote, reasonOf } from "./board-view/run-reason.ts";
import {
  EPICS, GREEN_HEAD, PLAN, PLANNED, TICKETS, blocker, keys, planned, reviewedRun, run,
  viewTicket,
} from "./board-view.test.support.ts";

test("no project chosen shows every ticket; chosen projects show only theirs, several at once, and (no project) is one of them", () => {
  assert.deepEqual(keys(visibleTickets(TICKETS)), ["NBF-1", "NBF-2", "NBF-3", "NBCA-4", "NBCA-5"]);
  assert.deepEqual(keys(visibleTickets(TICKETS, { projects: new Set(["Billing"]) })), ["NBCA-4", "NBCA-5"]);
  assert.deepEqual(keys(visibleTickets(TICKETS, { projects: new Set(["Billing", NO_PROJECT]) })), ["NBF-3", "NBCA-4", "NBCA-5"]);
});

test("the search narrows within the chosen projects, matching key, title or project, in any case", () => {
  assert.deepEqual(keys(visibleTickets(TICKETS, { projects: new Set(["Visual Explorer - GA"]), search: "  RACKS " })), ["NBF-2"]);
  assert.deepEqual(keys(visibleTickets(TICKETS, { search: "nbca" })), ["NBCA-4", "NBCA-5"]);
  assert.deepEqual(keys(visibleTickets(TICKETS, { projects: new Set(["Billing"]), search: "racks" })), [], "a search outside the chosen projects finds nothing");
});

test("a ticket has a plan when a file uploaded to it is named like one, and an ADR, a screenshot or no uploads at all is not one", () => {
  assert.deepEqual(PLANNED.map((x) => hasPlan(x, PLAN)), [true, false, false]);
});

test("the plan filter keeps the tickets with a plan, or those without, within the projects and search, and keeps all without a filter", () => {
  assert.deepEqual(keys(visibleTickets(PLANNED, { plan: { pattern: PLAN, choice: "with" } })), ["NBF-1"]);
  assert.deepEqual(keys(visibleTickets(PLANNED, { plan: { pattern: PLAN, choice: "without" } })), ["NBF-2", "NBF-3"]);
  assert.deepEqual(keys(visibleTickets(PLANNED, { projects: new Set([NO_PROJECT]), plan: { pattern: PLAN, choice: "without" } })), ["NBF-3"]);
  assert.deepEqual(keys(visibleTickets(PLANNED)), ["NBF-1", "NBF-2", "NBF-3"]);
});

test("an epic is never work for a worker: only the tickets under none count, and the filter keeps an epic only for a ticket it keeps under it", () => {
  assert.deepEqual(keys(workItems(EPICS)), ["E-2", "E-3", "E-5"]);
  assert.deepEqual(planCounts(EPICS, PLAN), { with: 1, without: 2 }, "an epic's own plan is not counted");
  assert.deepEqual(keys(visibleTickets(EPICS, { plan: { pattern: PLAN, choice: "with" } })), ["E-1", "E-2"], "E-4 has no plan and nothing under it does");
  assert.deepEqual(keys(visibleTickets(EPICS, { plan: { pattern: PLAN, choice: "without" } })), ["E-1", "E-3", "E-4", "E-5"],
    "E-1 has a plan but shows for E-3, so E-3 is not torn from its epic");
});

test("chosen priorities show only their tickets, several at once, and No priority is one of them", () => {
  assert.deepEqual(keys(visibleTickets(TICKETS, { priorities: new Set([1]) })), ["NBF-2"]);
  assert.deepEqual(keys(visibleTickets(TICKETS, { priorities: new Set([1, 0]) })), ["NBF-2", "NBF-3", "NBCA-5"]);
  assert.deepEqual(keys(visibleTickets(TICKETS, { priorities: new Set([0]), projects: new Set(["Billing"]) })), ["NBCA-5"], "it narrows the other filters");
  assert.deepEqual(keys(visibleTickets(TICKETS, { priorities: new Set() })), keys(TICKETS), "none chosen shows every ticket");
});

test("a priority keeps the epic above a ticket it keeps, whatever the epic's own priority", () => {
  const tree = [viewTicket("P-1", "Backlog", 0, 4, null), { ...viewTicket("P-2", "Backlog", 0, 1, null), parent: "P-1" }, { ...viewTicket("P-3", "Backlog", 0, 3, null), parent: "P-1" }];
  assert.deepEqual(keys(visibleTickets(tree, { priorities: new Set([1]) })), ["P-1", "P-2"]);
  assert.deepEqual(keys(visibleTickets(tree, { priorities: new Set([4]) })), [], "the epic's own Low is not a ticket of that priority");
});

test("the plan and priority filters are met by one ticket together, so an epic is not kept for two tickets that each meet one", () => {
  const tree = [
    viewTicket("E", "Backlog", 0, 2, null),
    { ...planned(viewTicket("A", "Backlog", 0, 4, null), "A-0001-plan-a.md"), parent: "E" },
    { ...viewTicket("B", "Backlog", 0, 1, null), parent: "E" },
  ];
  assert.deepEqual(keys(visibleTickets(tree, { plan: { pattern: PLAN, choice: "with" }, priorities: new Set([1]) })), []);
  assert.deepEqual(keys(visibleTickets(tree, { plan: { pattern: PLAN, choice: "without" }, priorities: new Set([1]) })), ["E", "B"]);
});

test("the priority chips count the tickets a worker can be given, most urgent first and none last, and leave out a priority no ticket has", () => {
  assert.deepEqual(priorityCounts(TICKETS), [[1, 1], [2, 1], [3, 1], [0, 2]]);
  assert.deepEqual(priorityCounts([viewTicket("P-1", "Backlog", 0, 4, null), { ...viewTicket("P-2", "Backlog", 0, 1, null), parent: "P-1" }]), [[1, 1]], "an epic is not counted");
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
  const epic = planned(viewTicket("NBF-10", "Backlog", 0, 2, null), "NBF-10-0001-plan-epic.md");
  const bare = { ...viewTicket("NBF-11", "Backlog", 0, 2, null), parent: "NBF-10" };
  const orphan = { ...viewTicket("NBF-12", "Backlog", 0, 2, null), parent: "NBF-3" };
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
    { ...viewTicket("NBF-1917", "In Progress", 2, 2, null, "Lint rules across the fleet"), parent: null },
    { ...viewTicket("NBF-1936", "Todo", 1, 2, null, "Shared config"), parent: "NBF-1917" },
    { ...viewTicket("NBF-1999", "Backlog", 0, 2, null, "A part of a part"), parent: "NBF-1936" },
    { ...viewTicket("VE-65", "Backlog", 0, 1, null, "Visual Explorer"), parent: "NBF-1917" },
    { ...viewTicket("VAL-11", "Backlog", 0, 2, null, "Validation"), parent: "NBF-1000" },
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
    { ...viewTicket("NBF-1917", "In Progress", 2, 2, null), parent: null },
    { ...viewTicket("NBF-1936", "Todo", 1, 2, null), parent: "NBF-1917" },
    { ...viewTicket("NBF-1999", "Backlog", 0, 2, null), parent: "NBF-1936" },
    { ...viewTicket("VE-65", "Backlog", 0, 1, null), parent: "NBF-1917" },
    { ...viewTicket("NBF-1", "Backlog", 0, 2, null), parent: null },
  ];
  const heads = groupByStatus(nested).flatMap(([, nodes]) => nodes);
  assert.equal(ticketCount(heads), 5);
  assert.equal(ticketCount(heads.find((n) => n.ticket.key === "NBF-1917")!.children), 3, "the tickets under the epic, a grandchild among them");
  assert.deepEqual(parentKeys(heads), ["NBF-1917", "NBF-1936"], "a ticket with nothing under it is no parent");
});

test("a parent's checkbox takes the tickets under it that can still be picked, ticked when all are selected and part ticked when some are", () => {
  const nested = [
    { ...viewTicket("NBF-1917", "In Progress", 2, 2, null), parent: null },
    { ...viewTicket("NBF-1936", "Todo", 1, 2, null), parent: "NBF-1917" },
    { ...viewTicket("NBF-1999", "Backlog", 0, 2, null), parent: "NBF-1936" },
    { ...viewTicket("VE-65", "Backlog", 0, 1, null), parent: "NBF-1917" },
    { ...viewTicket("VE-66", "Backlog", 0, 1, null), parent: "NBF-1917" },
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
    { ...viewTicket("VE-65", "Backlog", 0, 1, null), parent: "NBF-1917" },
    { ...viewTicket("NBF-1936", "In Progress", 2, 2, null), parent: "NBF-1917" },
    { ...viewTicket("NBF-1", "Backlog", 0, 2, null), parent: null },
  ];
  const parents = [
    { ...viewTicket("NBF-1917", "Todo", 1, 2, null, "Lint rules across the fleet"), parent: null },
    { ...viewTicket("NBF-1000", "Todo", 1, 2, null, "No shown child"), parent: null },
  ];
  const groups = groupByStatus(mine, parents);
  assert.deepEqual(groups.map(([status, nodes]) => [status, nodes.map((n) => `${n.ticket.key}${n.context ? " (context)" : ""}`)]),
    [["Backlog", ["NBF-1"]], ["Todo", ["NBF-1917 (context)"]]], "a parent with no shown child is left out");
  assert.deepEqual(groups[1][1][0].children.map((n) => n.ticket.key), ["VE-65", "NBF-1936"]);
  assert.deepEqual(keys(flatten(groups[1][1])), ["VE-65", "NBF-1936"], "the context parent cannot be picked");
  assert.deepEqual(groupByStatus(mine, [{ ...viewTicket("NBF-1", "Backlog", 0, 2, null), parent: null }]).flatMap(([, nodes]) => nodes.filter((n) => n.context)), [],
    "a parent that is the person's own is never a context node");
});

test("A11-144: a ticket another instance holds, shown with its state, cannot be selected", () => {
  assert.equal(selectable({ ...TICKETS[1], taken: "In Progress" }, []), false);
  assert.equal(selectable(TICKETS[1], []), true);
});

test("a ticket already on the queue cannot be selected again", () => {
  assert.equal(selectable(TICKETS[0], [{ ticket: { key: "NBF-1" }, phase: "queued" }]), false);
  assert.equal(selectable(TICKETS[1], [{ ticket: { key: "NBF-1" }, phase: "queued" }]), true);
});

test("A11-76: a ticket the tracker says has open sub-issues is a parent: not selectable, not work, and counted; with none open it is ordinary again", () => {
  const epic = { ...TICKETS[0], children: ["NBF-2", "NBF-3"] };
  const settled = { ...TICKETS[0], children: [] };
  assert.equal(isParentTicket(epic), true);
  assert.equal(openChildCount(epic), 2);
  assert.equal(childrenNote(epic), "Parent · 2 open sub-issues");
  assert.equal(childrenNote({ ...epic, children: ["NBF-2"] }), "Parent · 1 open sub-issue");
  assert.equal(selectable(epic, []), false, "never picked, even with none of its sub-issues in the list");
  assert.deepEqual(workItems([epic, TICKETS[1]]).map((x) => x.key), [TICKETS[1].key]);
  assert.equal(isParentTicket(settled), false);
  assert.equal(selectable(settled, []), true);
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

test("a live run is queued, in progress, or needs you while it waits on a person", () => {
  assert.equal(runStatus(run({ phase: "queued" })), "queued");
  assert.equal(runStatus(run({ phase: "starting" })), "working");
  assert.equal(runStatus(run({ phase: "running" })), "working");
  assert.equal(runStatus(run({ phase: "running", waiting: true })), "needs-you");
});

test("a finished run's outcome decides its status until the tracker settles the ticket", () => {
  assert.equal(runStatus(run({ outcome: { kind: "draft-pr" } })), "awaiting-review");
  for (const kind of ["needs-human", "wrong-repo", "no-outcome"]) assert.equal(runStatus(run({ outcome: { kind } })), "needs-you", kind);
  assert.equal(runStatus(run({ outcome: { kind: "crashed" } })), "failed");
  assert.equal(runStatus(run({ outcome: { kind: "stopped" } })), "cancelled");
  assert.equal(runStatus(run({ outcome: { kind: "draft-pr" }, trackerState: "started" })), "awaiting-review", "a ticket still open in the tracker");
});

test("a run that opened pull requests is settled by them once each has merged or closed, even while its ticket is in progress", () => {
  const prs = [{ url: "https://github.com/o/a/pull/1" }, { url: "https://github.com/o/b/pull/2" }];
  const settled = (states: Record<string, string>, trackerState = "started") => runStatus(run({ outcome: { kind: "draft-pr", prs }, pullStates: states, trackerState }));
  const [pullInA, pullInB] = prs.map(({ url }) => url);
  assert.equal(settled({ [pullInA]: "merged", [pullInB]: "merged" }), "completed");
  assert.equal(settled({ [pullInA]: "merged", [pullInB]: "open" }), "awaiting-review", "one still open");
  assert.equal(settled({ [pullInA]: "merged" }), "awaiting-review", "one the tracker has not reported");
  assert.equal(settled({ [pullInA]: "merged", [pullInB]: "closed" }), "completed", "some of the work landed");
  assert.equal(settled({ [pullInA]: "closed", [pullInB]: "closed" }), "cancelled", "none of it landed");
  assert.equal(settled({ [pullInA]: "merged", [pullInB]: "merged" }, "canceled"), "cancelled", "the tracker's word still wins");
  assert.equal(runStatus(run({ outcome: { kind: "draft-pr", prs: [] }, pullStates: {} })), "awaiting-review", "a run with no pull requests is not settled by them");
});

test("the tracker's word wins once it settles the ticket: completed once its pull requests merged, cancelled once it was canceled", () => {
  assert.equal(runStatus(run({ outcome: { kind: "draft-pr" }, trackerState: "completed" })), "completed");
  assert.equal(runStatus(run({ outcome: { kind: "needs-human" }, trackerState: "completed" })), "completed", "a person finished it by hand");
  assert.equal(runStatus(run({ outcome: { kind: "draft-pr" }, trackerState: "canceled" })), "cancelled");
  assert.equal(runStatus(run({ outcome: { kind: "draft-pr" }, trackerState: "duplicate" })), "cancelled");
  assert.equal(runStatus(run({ phase: "running", trackerState: "completed" })), "working", "a live run is not settled by a stale reading");
});

test("every status is counted, a status with no runs at zero, and the filters list them in order", () => {
  const counts = statusCounts([run({ phase: "queued" }), run({ phase: "queued" }), run({ outcome: { kind: "crashed" } })]);
  assert.equal(counts.get("queued"), 2);
  assert.equal(counts.get("failed"), 1);
  assert.equal(counts.get("completed"), 0);
  assert.deepEqual(RUN_STATUSES.map(({ status }) => status), ["needs-you", "talking", "working", "waiting", "planning", "reviewing", "blocked", "queued", "awaiting-review", "not-merging", "ready-to-merge", "publishing", "published", "checked", "completed", "failed", "cancelled"]);
});

test("a queued run is blocked until each ticket that blocks it is done in the tracker, or completed as a run on the queue", () => {
  const merged = "https://github.com/x/y/pull/1";
  const waiting = run({ ticket: { key: "APP-1" }, phase: "queued", blockers: [blocker("LIB-1", "started", "In Review"), blocker("LIB-2", "completed", "Done")] });
  const lib1 = run({ ticket: { key: "LIB-1" }, outcome: { kind: "draft-pr", prs: [{ url: merged }] }, pullStates: { [merged]: "open" } });
  assert.deepEqual(waitsOn(waiting, [waiting, lib1]), [blocker("LIB-1", "started", "In Review")], "LIB-2 is done in the tracker; LIB-1's pull request is open");
  assert.equal(runStatus(waiting, [waiting, lib1]), "blocked");
  const lib1Merged = { ...lib1, pullStates: { [merged]: "merged" } };
  assert.deepEqual(waitsOn(waiting, [waiting, lib1Merged]), [], "its run on the queue merged, though the tracker still has it in review");
  assert.equal(runStatus(waiting, [waiting, lib1Merged]), "queued");
  assert.deepEqual(waitsOn(waiting, [waiting]), [blocker("LIB-1", "started", "In Review")], "off the queue, only the tracker's word lets it go");
  assert.equal(runStatus(run({ phase: "queued" })), "queued", "a run with no blockers, or none read yet, is queued");
});

test("A11-497: a canceled or duplicate blocker holds nothing, and the run is counted as queued, not blocked", () => {
  const waiting = run({ ticket: { key: "APP-1" }, phase: "queued", blockers: [blocker("LIB-1", "canceled", "Canceled"), blocker("LIB-2", "duplicate", "Duplicate")] });
  assert.deepEqual(waitsOn(waiting, [waiting]), [], "the work it waited on will never finish, so nothing is worth waiting for");
  const merged = "https://github.com/x/y/pull/2";
  const lib = run({ ticket: { key: "LIB-3" }, outcome: { kind: "draft-pr", prs: [{ url: merged }] }, pullStates: { [merged]: "merged" } });
  const released = run({ ticket: { key: "APP-2" }, phase: "queued", blockers: [blocker("LIB-3", "started", "In Review")] });
  const held = run({ ticket: { key: "APP-3" }, phase: "queued", blockers: [blocker("LIB-1", "canceled", "Canceled"), blocker("LIB-4", "started", "In Progress")] });
  const counts = statusCounts([waiting, released, lib, held]);
  assert.deepEqual([counts.get("blocked"), counts.get("queued")], [1, 2], "APP-1's blockers will never finish and APP-2's merged, so both count as queued; APP-3 still waits on LIB-4");
  assert.deepEqual(runsShown([waiting, held], "blocked").map((e) => e.ticket.key), ["APP-3"]);
});

test("runs are listed most recently active first, and a filter keeps only its status", () => {
  const entries = [
    run({ ticket: { key: "OLD" }, phase: "queued", queuedAt: 1 }),
    run({ ticket: { key: "DONE" }, outcome: { kind: "draft-pr" }, queuedAt: 2, startedAt: 3, finishedAt: 9 }),
    run({ ticket: { key: "LIVE" }, phase: "running", queuedAt: 4, startedAt: 5 }),
  ];
  assert.deepEqual(runsShown(entries, null).map((e) => e.ticket.key), ["DONE", "LIVE", "OLD"]);
  assert.deepEqual(runsShown(entries, "queued").map((e) => e.ticket.key), ["OLD"]);
});

test("a batch runs on the default with the parts chosen for it in place, and keeps only the parts that differ from the default", () => {
  const defaults = { model: "sonnet", effort: "high" };
  assert.deepEqual(batchChoice(defaults, {}), defaults);
  assert.deepEqual(batchChoice(defaults, { model: "opus" }), { model: "opus", effort: "high" });
  assert.deepEqual(batchOverride(defaults, { model: "opus", effort: "high" }), { model: "opus" });
  assert.deepEqual(batchOverride(defaults, { model: "sonnet", effort: "high" }), {}, "a batch chosen back to the default is the default again");
  assert.deepEqual(batchOverride({ model: "opus", effort: "high" }, { model: "opus", effort: "max" }), { effort: "max" }, "a default that catches up drops that part");
});

test("the Pick footer says whether a batch runs on the default, and names the default when it does not", () => {
  const defaults = { model: "sonnet", effort: "high" };
  assert.equal(isDefaultBatch({}), true);
  assert.equal(isDefaultBatch({ effort: "max" }), false);
  assert.equal(batchNote(defaults, {}), "The default");
  assert.equal(batchNote(defaults, { effort: "max" }), "These tickets only. The default is sonnet at high effort");
});

test("the Queue button says what it will do", () => {
  assert.equal(workersLabel(1), "Up to 1 worker at once");
  assert.equal(workersLabel(3), "Up to 3 workers at once");
  assert.equal(queueLabel(0), "Select tickets to queue");
  assert.equal(queueLabel(1), "Queue 1 ticket");
  assert.equal(queueLabel(3), "Queue 3 tickets");
  assert.equal(queueLabel(3, 2), "Queue 3 tickets, planning 2 first");
  assert.equal(queueLabel(3, 3), "Queue 3 tickets, planning all first");
  assert.equal(queueLabel(1, 1), "Queue 1 ticket, planning it first");
});

test("a run offers what its state allows: Remove queued, Stop live, Close parked, Retry once closed, Approve for open pull requests, Dismiss once finished", () => {
  const run = (phase: string, fields: Partial<ViewEntry> = {}): ViewEntry => ({ ticket: { key: "NBF-1" }, phase, ...fields });
  const handedBack = { outcome: { kind: "needs-human" } };
  assert.deepEqual(runActions(run("queued")), ["remove"]);
  assert.deepEqual(runActions(run("starting")), ["stop"]);
  assert.deepEqual(runActions(run("running", { workspace: "w1", pane: "w1:p1" })), ["stop"]);
  assert.deepEqual(runActions(run("finished", { ...handedBack, workspace: "w1", pane: "w1:p1" })), ["close", "dismiss"], "its workspace is still open, so no retry yet");
  assert.deepEqual(runActions(run("finished", handedBack)), ["retry", "talk", "dismiss"]);
  const open = "https://github.com/x/y/pull/1";
  const draft = { outcome: { kind: "draft-pr", prs: [{ url: open }] }, pullStates: { [open]: "open" } };
  assert.deepEqual(runActions(run("finished", draft)), ["approve", "talk", "dismiss"], "a draft pull request is the result: it is approved, not retried");
  assert.deepEqual(runActions(run("finished", { ...draft, outcome: { kind: "reviewed", prs: [{ url: open }] } })), ["respond", "talk", "dismiss"], "a reviewed one answers its feedback: its pull requests are ready already");
  assert.deepEqual(runActions(run("finished", { ...draft, pullStates: { [open]: "merged" } })), ["dismiss"], "merged pull requests are done");
  assert.deepEqual(runActions(run("finished", { ...draft, trackerState: "canceled" })), ["dismiss"], "a canceled ticket is done");
  assert.deepEqual(runActions(run("finished", { outcome: { kind: "crashed" }, trackerState: "completed" })), ["dismiss"], "a completed ticket is done");
});

test("a review run shows as Reviewing while it works, and its reviewed pull requests as Ready to merge until they merge", () => {
  const url = "https://github.com/x/y/pull/1";
  const review = [{ url }];
  assert.equal(runStatus(run({ phase: "running", review })), "reviewing");
  assert.equal(runStatus(run({ phase: "running", review, waiting: true })), "needs-you", "a dialog still needs the person");
  const reviewed = run({ outcome: { kind: "reviewed", prs: review }, pullStates: { [url]: "open" }, pullHeads: { [url]: GREEN_HEAD } });
  assert.equal(runStatus(reviewed), "ready-to-merge");
  assert.equal(runStatus({ ...reviewed, pullStates: { [url]: "merged" } }), "completed");
});

test("A11-179: a reviewed run whose pull request has no approval at its head is Awaiting review, and says review: none yet, with its outcome still reviewed", () => {
  const unreviewed = reviewedRun({ approved: false, review: "none" });
  assert.deepEqual([unreviewed.status, unreviewed.line, unreviewed.kind], ["awaiting-review", "review: none yet at 58848c34", "reviewed"]);
  const changes = reviewedRun({ approved: false, review: "changes-requested" });
  assert.deepEqual([changes.status, changes.line], ["awaiting-review", "changes requested at 58848c34"]);
  assert.equal(publishable(unreviewed.entry), false, "a person cannot tick Publish on it");
  assert.equal(isWatched(unreviewed.entry), true, "and it is read again until it merges, or it could never become ready");
});

test("a review comment at the head is named where no review is, and the run still awaits an approving review: it is never an approval", () => {
  const commentReview = { author: "ci-bot", at: 1 };
  const commented = reviewedRun({ approved: false, review: "none", commentReview });
  assert.deepEqual([commented.status, commented.line, commented.kind], ["awaiting-review", "review comment by ci-bot at 58848c34, awaiting approval", "reviewed"]);
  assert.deepEqual([isPullReadyToMerge(commented.entry, commented.url), isReadyToMerge(commented.entry), publishable(commented.entry)], [false, false, false], "not ready, whatever the comment says");
  assert.equal(reviewedRun({ approved: false, review: "none", commentReview, red: ["gate"] }).line, "review comment by ci-bot at 58848c34, awaiting approval; checks red: gate", "one clause, then the checks");
  assert.equal(reviewedRun({ approved: false, review: "none" }).line, "review: none yet at 58848c34", "without one the card says what it said");
  assert.equal(reviewedRun({ approved: false, review: "changes-requested", commentReview }).line, "changes requested at 58848c34", "changes requested outranks it");
  const approved = reviewedRun({ commentReview });
  assert.deepEqual([approved.status, isPullReadyToMerge(approved.entry, approved.url)], ["ready-to-merge", true], "an approved head reads as it did");
});

test("A11-179: a reviewed run whose pull request is approved but has a required check red is Awaiting review, and names the check", () => {
  const red = reviewedRun({ red: ["gate"] });
  assert.deepEqual([red.status, red.line, red.kind], ["awaiting-review", "checks red: gate", "reviewed"]);
  const both = reviewedRun({ approved: false, review: "none", red: ["gate", "refusalOwners"] });
  assert.equal(both.line, "review: none yet at 58848c34; checks red: gate, refusalOwners", "the review first, then the checks");
  const running = reviewedRun({ pending: ["gate", "suite"] });
  assert.deepEqual([running.status, running.line], ["awaiting-review", "checks not passed: gate, suite"], "a required check that has not concluded is not green");
  const all = reviewedRun({ review: "none", red: ["gate"], pending: ["suite"] });
  assert.equal(all.line, "review: none yet at 58848c34; checks red: gate; checks not passed: suite", "in the order review, red, running");
});

test("A11-179: a reviewed run whose pull request is approved at its head with every required check green is Ready to merge, with nothing it waits on", () => {
  const ready = reviewedRun({});
  assert.deepEqual([ready.status, ready.line, ready.kind, publishable(ready.entry), isReadyToMerge(ready.entry), mergeWaitLine(ready.entry)], ["ready-to-merge", null, "reviewed", true, true, null]);
});

test("A11-179: a pull request the watch has not read for readiness, or whose host does not say, is not proven ready: not read yet", () => {
  assert.deepEqual([reviewedRun(null).status, reviewedRun(null).line], ["awaiting-review", "not read yet"], "no watch has recorded a head");
  const url = reviewedRun(null).url;
  for (const [why, head] of [["a head recorded before readiness was read", { head: "h1", approved: true }], ["a host that does not say its checks", { head: "h1", approved: true, review: "approved", red: [] }],
    ["a host that does not say its review", { head: "h1", approved: true, red: [], pending: [] }]] as const) {
    const unread = run({ outcome: { kind: "reviewed", prs: [{ url }] }, pullStates: { [url]: "open" }, pullHeads: { [url]: head } });
    assert.deepEqual([runStatus(unread), reasonOf(unread).line], ["awaiting-review", "not read yet"], why);
  }
});

test("A11-179: every open pull request of a reviewed run has to be ready, and each is named by its address when more than one waits", () => {
  const [one, two] = ["https://github.com/a11ign/agent-org/pull/1", "https://github.com/a11ign/control/pull/2"];
  const both = (second: object) => run({ outcome: { kind: "reviewed", prs: [{ url: one }, { url: two }] }, pullStates: { [one]: "open", [two]: "open" }, pullHeads: { [one]: GREEN_HEAD, [two]: { ...GREEN_HEAD, ...second } } });
  assert.equal(runStatus(both({})), "ready-to-merge");
  assert.deepEqual([runStatus(both({ red: ["gate"] })), reasonOf(both({ red: ["gate"] })).line], ["awaiting-review", "a11ign/control #2: checks red: gate"], "one pull request that is not ready is enough");
  assert.equal(reasonOf(both({ review: "none", approved: false })).line, "a11ign/control #2: review: none yet at 1a2b3c4d");
  const merged = run({ outcome: { kind: "reviewed", prs: [{ url: one }, { url: two }] }, pullStates: { [one]: "open", [two]: "merged" }, pullHeads: { [one]: GREEN_HEAD } });
  assert.equal(runStatus(merged), "ready-to-merge", "a merged pull request is not waited for");
});

test("A11-179: a check red that the board named not this run's is marked so in the red clause, only at the head it was named for, and the card's note names where and who owns it", () => {
  const url = "https://github.com/a11ign/a11ign/pull/5717";
  const waiting = (checkHeads: ViewEntry["checkHeads"]) => reviewedRun({ approved: false, review: "none", red: ["gate", "refusalOwners"] }, { checkHeads }).entry;
  const named = waiting({ [url]: { head: "58848c34a1b2", step: "not-ours", note: "refusalOwners is red on main / not this run's; owned by A11-127", notOurs: { refusalOwners: "A11-127" } } });
  assert.equal(reasonOf(named).line, "review: none yet at 58848c34; checks red: gate, refusalOwners (not this run's)");
  assert.equal(checkNote(named), "refusalOwners is red on main / not this run's; owned by A11-127", "the note says where it is red and which ticket owns it");
  assert.equal(runStatus(named), "awaiting-review", "a red check that is not the run's still keeps the pull request from being ready: GitHub would not merge it");
  const stale = waiting({ [url]: { head: "0ld0ld0ld0ld", step: "not-ours", note: "x", notOurs: { refusalOwners: null } } });
  assert.equal(reasonOf(stale).line, "review: none yet at 58848c34; checks red: gate, refusalOwners", "a record made at another head marks nothing");
});

test("A11-179, HEY-105: a reviewed or ready-pr run that is Awaiting review gets the clause line; a handed-back run and a Published one keep their own", () => {
  const url = "https://github.com/a11ign/a11ign/pull/5717";
  const unready = { approved: false, review: "none" as const };
  assert.equal(reasonOf(run({ outcome: { kind: "ready-pr", prs: [{ url }] }, pullStates: { [url]: "open" }, pullHeads: { [url]: { ...GREEN_HEAD, ...unready, head: "58848c34a1b2" } } })).line, "review: none yet at 58848c34");
  assert.equal(reasonOf(reviewedRun(unready, { handedBack: "keeps getting feedback" }).entry).line, "Off the escalation list: keeps getting feedback");
  const published = reviewedRun(unready, { published: { link: null } });
  assert.deepEqual([published.status, published.line], ["published", null], "a published run is as it was");
  assert.equal(reasonOf(reviewedRun(unready, { pullStates: { "https://github.com/a11ign/a11ign/pull/5717": "merged" } }).entry).line, "completed: a11ign/a11ign #5717 merged");
});

test("A11-153: a finished run whose pull requests have all merged is Completed, whatever kind its outcome was, and one whose all closed unmerged is Cancelled", () => {
  const url = "https://github.com/x/y/pull/1";
  const other = "https://github.com/x/y/pull/2";
  const review = [{ url }];
  for (const outcome of [{ kind: "needs-human", reason: "which colour?" }, { kind: "crashed", reason: "x" }, { kind: "stopped" }, { kind: "no-outcome" }, { kind: "wrong-repo", where: "a/b" }]) {
    const finished = run({ outcome, review, pullStates: { [url]: "open" } });
    assert.notEqual(runStatus(finished), "completed", `${outcome.kind}: open is not done`);
    assert.equal(runStatus({ ...finished, pullStates: { [url]: "merged" } }), "completed", `${outcome.kind}: merged is Completed`);
    assert.equal(runStatus({ ...finished, pullStates: { [url]: "closed" } }), "cancelled", `${outcome.kind}: closed unmerged is Cancelled`);
  }
  const pair = run({ outcome: { kind: "needs-human", reason: "q" }, review: [{ url }, { url: other }] });
  assert.equal(runStatus({ ...pair, pullStates: { [url]: "merged", [other]: "open" } }), "needs-you", "one still open keeps it open");
  assert.equal(runStatus({ ...pair, pullStates: { [url]: "merged", [other]: "closed" } }), "completed", "a merge and a close is Completed, as for a result");
  assert.equal(settledByPulls(run({ outcome: { kind: "needs-human", reason: "q" }, pullStates: { [url]: "merged" } })), null, "a pull request the ticket links but the run did not make is not its work");
  assert.equal(runStatus(run({ trackerState: "canceled", outcome: { kind: "needs-human", reason: "q" }, review, pullStates: { [url]: "merged" } })), "cancelled", "the tracker's word still comes first");
});

/*
 * New tickets (A11-94, A11-124): the form and a run's controls, as the page draws them.
 */

