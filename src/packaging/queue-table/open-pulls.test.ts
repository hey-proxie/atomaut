import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { forgetActivation } from "../../plugins/active.ts";
import type { FakeRowPull } from "../../plugins/fakes/code-host-rows.ts";
import { prRow, renderOpenPRs, armedState, queueEntries, openPRs, requiredContexts } from "../../queue/queue-table.ts";
import { blankComments } from "../../lib/blank-comments.ts";
import { NOW, pr, tableWorld } from "./queue-table-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { ArmedRow } from "./open-pulls.types.ts";
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git

afterEach(() => forgetActivation());

test("requiredContexts is the list the code host reads, and null (printed as unknown) when it reads none -- not a default", () => {
  const world = tableWorld();
  world.gate.requiredChecks = ["gate"];
  assert.deepEqual(requiredContexts(), ["gate"]);
  world.gate.requiredChecks = null;
  assert.equal(requiredContexts(), null);
  world.gate.requiredChecks = [];
  assert.equal(requiredContexts(), null, "the classic `contexts: []` must not read as 'nothing is required'");
});

/**
 * REST has no merge-queue field: a pull request at the front of the queue reads auto_merge null, so its queue state comes from GraphQL.
 * @param over the fields that differ from the default pull request
 */
const restPr = (over = {}) => ({ number: 2239, head: { ref: "agent/x-2239", sha: "b".repeat(40) },
  updated_at: "2026-09-23T21:03:00Z", auto_merge: null, draft: false, labels: [], ...over });
/** The observed shape (#2239 at 2026-09-23T21:03:26Z): REST `auto_merge: null`, GraphQL says position 1. */
const queuedNode = { number: 2239, autoMergeRequest: null,
  mergeQueueEntry: { state: "AWAITING_CHECKS", position: 1 } };
const plainNode = (number: number) => ({ number, autoMergeRequest: null, mergeQueueEntry: null });
const armedLine = (rows: unknown[]) => renderOpenPRs(rows.map((r) => prRow(r as never, 0, NOW))).lines[0];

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
  const queueOfOtherPull = new Map([[7, plainNode(7)]]);
  assert.equal(armedState(restPr({ number: 9 }), queueOfOtherPull).armed, null,
    "a PR absent from the queue answer is unread, not unqueued");
});

test("#2245 a queued PR held by a person is the FAILURE state HELD+ARMED, not plain HELD", () => {
  const state = armedState(restPr(), new Map([[2239, queuedNode]]));
  assert.match(armedLine([pr({ number: 2239, holders: ["ceo"], ...state })]), /HELD\+ARMED\(ceo\)/);
});

/**
 * The observed shape: the pull request's auto-merge is off, and the queue says position 1.
 * @param pull the open pull request the queue entry is for
 */
const queuedAtFront = (pull: FakeRowPull) => ({ state: "AWAITING_CHECKS", enqueuedAt: "2026-09-23T21:03:26Z", position: 1, headSha: pull.headRefOid ?? null, pull: pull.number, pullId: `PR_${pull.number}` });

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
  assert.deepEqual(rows.map((r: ArmedRow) => r.armed), [null, true]);
  assert.equal(queueEntries(), null, "an unreadable queue is null, never an empty map");
});

test("#2245 a failing REST list is still `null` -- the queue call does not paper over it", () => {
  const world = tableWorld();
  world.queue.entries = [queuedAtFront(openPull(world))];
  world.failures.set("openPullRowsOf", new Error("REST down"));
  assert.equal(openPRs(), null);
});

/**
 * The check runs of a head the code host reads: REST check runs, `conclusion` LOWER-CASE.
 * @param runs each check run, as its name and its conclusion
 */
const checkRuns = (...runs: [string, string][]) =>
  runs.map(([name, conclusion], id) => ({ id, name, status: "completed", conclusion, completedAt: "2026-10-02T08:00:00Z" }));
/** `openPRs` over one PR carrying `labels` whose head has `runs`, returning its row five commits behind. */
function tableRow(labels: string[], runs: [string, string][]) {
  const world = tableWorld();
  openPull(world, { labels, checkRuns: checkRuns(...runs) });
  return prRow(openPRs()![0], 5, NOW);
}

/**
 * An open pull request in the world, as the listing carries it: on `agent/x-2239`, not armed, with nothing running.
 * @param world the fake code host's world, which the pull request is put in
 * @param over the fields that differ from the default pull request
 */
function openPull(world: ReturnType<typeof tableWorld>, over: Partial<FakeRowPull> = {}): FakeRowPull {
  const pull: FakeRowPull = { number: 2239, body: "", headRefName: "agent/x-2239", labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-09-23T21:03:00Z", updatedAt: "2026-09-23T21:03:00Z",
    comments: [], headRefOid: "b".repeat(40), ...over };
  world.pulls.set(pull.number, pull);
  return pull;
}
const HOLD_ONLY: [string, string][] = [["deliberateRefusals", "failure"], ["gate", "failure"], ["check", "success"]];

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
  const row = tableRow([], HOLD_ONLY);
  assert.deepEqual(row.red!.toSorted(compareCodeUnits), ["deliberateRefusals", "gate"]);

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

/** The three spellings of the auto-merge and queue fields may appear in code only inside `armedState` and the GraphQL query constant. */
const AUTO_MERGE_FIELDS = /auto_merge|autoMergeRequest|mergeQueueEntry/;

/** The code of `source` with comments, `armedState`'s body and `QUEUE_QUERY`'s string removed, and the return type of `queueEntries` too, since a type annotation names the fields without reading them. */
function codeOutsideArmedState(source: string): string {
  const uncommented = blankComments(source);
  const start = uncommented.indexOf("export function armedState(");
  assert.ok(start !== -1, "armedState is in the script");
  const end = uncommented.indexOf("\n}\n", start);
  assert.ok(end > start, "armedState's body ends");
  return (uncommented.slice(0, start) + uncommented.slice(end))
    .replace(/export const QUEUE_QUERY =[\s\S]*?;\n/, "")
    .replace(/(export function queueEntries\([^\n]*\)): Map<[^\n]*> \| null \{/, "$1 {");
}

const queueTableSource = () => readFileSync(new URL("../../queue/queue-table.ts", import.meta.url), "utf8");

test("#2245 no second derivation of `armed`, however spelled: the fields are read only inside armedState", () => {
  const outside = codeOutsideArmedState(queueTableSource());
  assert.doesNotMatch(outside, AUTO_MERGE_FIELDS, "a REST/GraphQL arming field is read outside armedState");
  const inside = queueTableSource().split("export function armedState(", 2)[1].split("\n}\n", 1)[0];
  assert.match(inside, /const armed = armedFromApi\(view\);/, "armedState asks the shared predicate");
});

test("#2245 CONTROL for the source guard: a renamed raw derivation IS caught, and the shipped file is NOT", () => {
  const renamed = queueTableSource().replace("armed: pr.armed,", "armed: Boolean(pr.auto_merge),");
  assert.notEqual(renamed, queueTableSource(), "the mutation applied");
  assert.match(codeOutsideArmedState(renamed), AUTO_MERGE_FIELDS);
  assert.doesNotMatch(codeOutsideArmedState(queueTableSource()), AUTO_MERGE_FIELDS);
});
