/**
 * Does the row being claimed carry its own open `blockedBy` edge? A row the gate shelves must refuse a claim too, because a claim by label could otherwise reach it.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { present } from "../../lib/present.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { blockedByEdgeReason, lookupBlockedByEdge } from "../../row-claim/eligibility/blocked-by-edge-rule.ts";

test("#1886's own acceptance shape: an open blockedBy edge refuses, naming the blocking issue(s)", () => {
  const row = { blockedBy: { nodes: [{ number: 1878, state: "OPEN" }, { number: 1883, state: "OPEN" }] } };
  const reason = blockedByEdgeReason(row);
  assert.ok(reason);
  assert.match(reason as string, /#1878/);
  assert.match(reason as string, /#1883/);
});

test("a CLOSED blockedBy edge is a wait that has cleared -- proceeds silently", () => {
  const row = { blockedBy: { nodes: [{ number: 1878, state: "CLOSED" }] } };
  assert.equal(blockedByEdgeReason(row), null);
});

test("no blockedBy edge at all is the common case -- proceeds silently", () => {
  assert.equal(blockedByEdgeReason({}), null);
  assert.equal(blockedByEdgeReason({ blockedBy: { nodes: [] } }), null);
});

test("a `Not-before:` date wait is NOT this rule's concern -- only the row kind refuses here", () => {
  const row = { body: "## Not-before: 2099-01-01", blockedBy: { nodes: [] } };
  assert.equal(blockedByEdgeReason(row), null,
    "a date-only wait is a different mechanism than this row's Region names; not this check's job");
});

test("a failed lookup fails OPEN, never blocking a claim on a network error", () => {
  assert.equal(blockedByEdgeReason(null), null,
    "matches B2/B4: this protects the session's ability to claim ANYTHING, not a verdict about evidence");
});

afterEach(() => forgetActivation());

const unreached = (): string => { throw new Error("a run was made: the code host's rows answer from the world, not from a `gh`"); };

function fakeWorld() {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.rows.set(1852, fakeRow(world, 1852, { blockedBy: [5] }));
  world.rows.set(5, fakeRow(world, 5));
  substituteCodeHost(host);
  return world;
}

test("lookupBlockedByEdge reads exactly this row's blockedBy, each blocker with its state", () => {
  const world = fakeWorld();
  const result = lookupBlockedByEdge(1852, { run: unreached, repo: world.repo });
  assert.deepEqual(result, { blockedBy: { nodes: [{ number: 5, state: "OPEN" }] } });
  present(world.rows.get(5), "the blocking row numbered 5").state = "CLOSED";
  assert.deepEqual(lookupBlockedByEdge(1852, { run: unreached, repo: world.repo }), { blockedBy: { nodes: [{ number: 5, state: "CLOSED" }] } }, "the state is read each time, not remembered");
});

test("lookupBlockedByEdge returns null, not a throw, on a failed read", () => {
  const world = fakeWorld();
  world.failures.set("blockedByOf", new Error("gh: rate limited"));
  assert.equal(lookupBlockedByEdge(1852, { run: unreached, repo: world.repo }), null);
  assert.equal(lookupBlockedByEdge(404, { run: unreached, repo: fakeWorld().repo }), null, "a row that cannot be read is null as well");
});
