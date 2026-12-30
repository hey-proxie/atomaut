import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { keys } from "../../queue-view/board-view.test.support.ts";
import { TICKETS, viewTicket } from "../view-entries-fixture.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";
import { flatten, groupByStatus, isSelectable, parentKeys,parentTick, ticketCount } from "./ticket-tree.ts";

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

test("A11-134: a ticket the server says holds an open decision cannot be selected, and an ordinary one can", () => {
  const held = { ...TICKETS[0], needsDecision: { kind: "decision", reason: "held" } };
  assert.equal(isSelectable(held, []), false);
  assert.equal(isSelectable(TICKETS[0], []), true);
});
