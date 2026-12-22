/**
 * Split out of `src/packaging/queue-table.test.ts` (part 3) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  prRow, requiredContexts, openPRs, armedState, queueEntries, renderOpenPRs,
} from "../queue-table.ts";
import { forgetActivation } from "../plugins/active.ts";

import {
  AUTO_MERGE_FIELDS, HOLD_ONLY, NOW, armedLine, codeOutsideArmedState, openPull, plainNode, pr,
  queueTableSource, queuedAtFront, queuedNode, restPr, tableRow, tableWorld,
} from "./queue-table.test.support.ts";

afterEach(() => forgetActivation());

// How the required checks are READ -- through `branches/main` and the rulesets, never the admin-only protection endpoint a non-admin credential is refused with a 404 (#2331), the rulesets when classic protection is gone
// (#5020), and a protected branch with no list or no rule at all being unknown, never a default -- is the plugin's (`plugins/github/rows/required-contexts.test.ts`, whose cases these four were: they drove the reader
// through a `gh` first on PATH). What the table does with the answer is below.
test("requiredContexts is the list the code host reads, and null (printed as unknown) when it reads none -- not a default", () => {
  const world = tableWorld();
  world.gate.requiredChecks = ["gate"];
  assert.deepEqual(requiredContexts(), ["gate"]);
  world.gate.requiredChecks = null;
  assert.equal(requiredContexts(), null);
  world.gate.requiredChecks = [];
  assert.equal(requiredContexts(), null, "the classic `contexts: []` must not read as 'nothing is required'");
});

test("#2245 a pull request at the FRONT of the queue is QUEUED, never UNARMED", () => {
  const state = armedState(restPr(), new Map([[2239, queuedNode]]));
  assert.equal(state.armed, true, "REST auto_merge is null and the queue entry alone makes it armed");
  const line = armedLine([pr({ number: 2239, ...state })]);
  assert.match(line, /QUEUED\(1\)/);
  assert.doesNotMatch(line, /UNARMED/);
});

test("#2245 CONTROL: in neither state, with the queue READ, is UNARMED -- the word still means something", () => {
  const state = armedState(restPr({ number: 7 }), new Map([[7, plainNode(7)]]));
  assert.deepEqual(state, { armed: false, queue: null });
  assert.match(armedLine([pr({ number: 7, ...state })]), /UNARMED/);
});

test("#2245 a pending auto-merge is still `armed`, and is not called QUEUED", () => {
  const state = armedState(restPr({ number: 8, auto_merge: { merge_method: "merge" } }), new Map([[8, plainNode(8)]]));
  assert.equal(state.armed, true);
  const line = armedLine([pr({ number: 8, ...state })]);
  assert.match(line, /armed /);
  assert.doesNotMatch(line, /QUEUED|UNARMED/);
});

test("#2245 an UNREADABLE queue is `armed?` and INCOMPLETE, never UNARMED -- the defect must not return by outage", () => {
  const state = armedState(restPr(), null);
  assert.equal(state.armed, null);
  const { lines, incomplete } = renderOpenPRs([prRow(pr({ ...state }), 0, NOW)]);
  assert.match(lines[0], /armed\?/);
  assert.doesNotMatch(lines[0], /UNARMED/);
  assert.equal(incomplete, true);
  assert.equal(armedState(restPr({ auto_merge: { merge_method: "merge" } }), null).armed, true,
    "a REST auto_merge that is set is armed whatever the queue read said");
  assert.equal(armedState(restPr({ number: 9 }), new Map([[7, plainNode(7)]])).armed, null,
    "a PR absent from the queue answer is unread, not unqueued");
});

test("#2245 a queued PR held by a person is the FAILURE state HELD+ARMED, not plain HELD", () => {
  const state = armedState(restPr(), new Map([[2239, queuedNode]]));
  assert.match(armedLine([pr({ number: 2239, holders: ["ceo"], ...state })]), /HELD\+ARMED\(ceo\)/);
});

test("#2245 openPRs asks the QUEUE as well as the REST list, and reads a queued PR as armed", () => {
  const world = tableWorld();
  world.queue.entries = [queuedAtFront(openPull(world))];
  const rows = openPRs()!;
  assert.equal(world.calls.filter((call) => call === "pullQueueStatesOf").length, 1,
    "ONE bulk queue call for the whole list -- not a call per pull request");
  assert.ok(world.calls.includes("openPullRowsOf"), "the REST list");
  assert.equal(rows[0].armed, true);
  assert.deepEqual(rows[0].queue, { state: "AWAITING_CHECKS", position: 1 });
});

test("#2245 a FAILING queue call leaves openPRs answering from REST, with armed unknown for the unarmed", () => {
  const world = tableWorld();
  openPull(world);
  openPull(world, { number: 3, headRefName: "agent/y-3", headRefOid: "c".repeat(40), armed: true });
  world.failures.set("pullQueueStatesOf", new Error("GraphQL pool exhausted"));
  const rows = openPRs()!;
  assert.deepEqual(rows.map((r: { armed: boolean | null }) => r.armed), [null, true]);
  assert.equal(queueEntries(), null, "an unreadable queue is null, never an empty map");
});

test("#2245 a failing REST list is still `null` -- the queue call does not paper over it", () => {
  const world = tableWorld();
  world.queue.entries = [queuedAtFront(openPull(world))];
  world.failures.set("openPullRowsOf", new Error("REST down"));
  assert.equal(openPRs(), null);
});

test("#2981 a HELD PR whose only red is the hold's own two jobs carries no `red` and is NOT absorbed", () => {
  const row = tableRow(["hold:ceo"], HOLD_ONLY);
  assert.deepEqual(row.holders, ["hold:ceo"], "the hold is read off the same listing as the rest of the row");
  assert.deepEqual(row.red, [], "deliberateRefusals and gate fail BY DESIGN on a hold (#2883, #2954)");
  assert.equal(row.absorbed, false, "behind and held is a decision somebody made, not a red its owner is fixing");
});

test("#2981 a HELD PR with a REAL red is still absorbed, and the table names the real one", () => {
  const row = tableRow(["hold:ceo"], [...HOLD_ONLY, ["docs", "failure"]]);
  assert.deepEqual(row.red, ["docs"], "the hold's own jobs are left out, the real failure is not");
  assert.equal(row.absorbed, true);
});

test("#2981 POSITIVE CONTROL: the same two jobs on an UNHELD PR are a breakage, and absorbed when behind", () => {
  // `deliberateRefusals` failing with no hold is #294's head-vs-tip race or #549's `Closes` mismatch.
  const row = tableRow([], HOLD_ONLY);
  assert.deepEqual([...row.red!].sort(), ["deliberateRefusals", "gate"]);
  assert.equal(row.absorbed, true);
});

test("#2981 an unreadable check list stays `null` through the adapter, never an empty list of reds", () => {
  const world = tableWorld();
  const pull = openPull(world, { labels: ["hold:ceo"] });
  world.tail.queue.checks.set(pull.headRefOid!, new Error("check-runs refused"));
  assert.equal(openPRs()![0].redChecks, null);
});

test("#2981 a running, skipped or cancelled check is not red for the table either", () => {
  const row = tableRow([], [["a", "cancelled"], ["b", "skipped"], ["c", "neutral"], ["d", "success"]]);
  assert.deepEqual(row.red, []);
});

test("#2245 no second derivation of `armed`, however spelled: the fields are read only inside armedState", () => {
  const outside = codeOutsideArmedState(queueTableSource());
  assert.doesNotMatch(outside, AUTO_MERGE_FIELDS, "a REST/GraphQL arming field is read outside armedState");
  const inside = queueTableSource().split("export function armedState(")[1].split("\n}\n")[0];
  assert.match(inside, /const armed = armedFromApi\(view\);/, "armedState asks the shared predicate");
});

test("#2245 CONTROL for the source guard: a renamed raw derivation IS caught, and the shipped file is NOT", () => {
  const renamed = queueTableSource().replace("armed: pr.armed,", "armed: Boolean(pr.auto_merge),");
  assert.notEqual(renamed, queueTableSource(), "the mutation applied");
  assert.match(codeOutsideArmedState(renamed), AUTO_MERGE_FIELDS);
  assert.doesNotMatch(codeOutsideArmedState(queueTableSource()), AUTO_MERGE_FIELDS);
});
