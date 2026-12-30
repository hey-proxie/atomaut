/**
 * #2241: a held row waiting on a `Not-before:` date, a blocker or an answer does not refuse a claim, and every wait that cannot be read fails closed.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { present } from "../../lib/present.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { type FakeRow, fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { inBuildReason } from "../../row-claim/held-row/own-pr-health-rule.ts";
import { lookupHeldRows } from "../../row-claim/held-row/own-pr-health-rule/held-row-facts.ts";
import { isInBuild } from "../../row-claim/held-row/own-pr-health-rule/in-build.ts";
import { dependenciesOf, fakeWorld, heldRow, proposedRow } from "./own-pr-health-fixture.ts";

afterEach(() => forgetActivation());


/**
 * A held row whose `Not-before:` lies in the future, as the gate reads it. A refusal produces no waiting condition, so only a wait the gate reads lifts the refusal.
 */
const shelved1926 = { number: 1926, body: "Not-before: 2026-09-24T01:30:00Z", labels: [] as string[],
  declaresPaths: true, subIssues: 0, closingPr: undefined };
const EVENING = Date.parse("2026-09-23T21:05:00Z");
const AFTER_THE_RUN = Date.parse("2026-09-24T09:40:00Z");

test("#2241 (1): the Open-check's own row -- a held row waiting on a future `Not-before:` -- does not refuse", () => {
  assert.equal(isInBuild(shelved1926), true, "still a row somebody owes a commit for: only the WAIT changed");
  assert.equal(inBuildReason([shelved1926], { nowMs: EVENING }), null);
});

test("#2241 (1): each of the three waiting conditions `waitingOn` reads lifts the refusal", () => {
  const dated = { ...shelved1926, body: "Not-before: 2099-01-01" };
  const blocked = { ...shelved1926, body: "", blockedBy: { nodes: [{ number: 1918, state: "OPEN" }] } };
  const answer = { ...shelved1926, body: "", labels: [{ name: "answer:ceo" }] };
  const waitingRows = Object.entries({ dated, blocked, answer });
  for (const [name, row] of waitingRows) {
    assert.equal(inBuildReason([row], { nowMs: EVENING }), null, `${name}: the gate shelves it, so B2 must not hand it back`);
  }
});

test("#2241 (2) POSITIVE CONTROL: a held row with NO waiting condition still refuses -- B2 is not deleted", () => {
  const reason = inBuildReason([{ ...shelved1926, body: "## Region\n\n```\nscripts/held.mjs\n```\n" }], { nowMs: EVENING });
  assert.ok(reason, "a fix returning null for every held row has deleted B2");
  assert.match(reason as string, /#1926 is IN BUILD/);
});

test("#2241 (2) POSITIVE CONTROL: a `Not-before:` that has PASSED refuses again", () => {
  assert.ok(inBuildReason([shelved1926], { nowMs: AFTER_THE_RUN }), "the run is over: the commit is owed today");
  const dateOnly = { ...shelved1926, body: "Not-before: 2026-09-23" };
  assert.ok(inBuildReason([dateOnly], { nowMs: EVENING }), "a date-only value is midnight UTC of that date, and 21:05Z is past it");
  assert.equal(inBuildReason([dateOnly], { nowMs: Date.parse("2026-09-22T21:05:00Z") }), null, "and the day before it is a wait");
});

test("#2241 (2) POSITIVE CONTROL: a CLOSED blocker is a condition that has CLEARED, so it refuses", () => {
  const cleared = { ...shelved1926, body: "", blockedBy: { nodes: [{ number: 1918, state: "CLOSED" }] } };
  assert.ok(inBuildReason([cleared], { nowMs: EVENING }));
});

test("#2241 (3): a session's own CHANGES_REQUESTED still refuses while ANOTHER held row is waiting", () => {
  const reason = inBuildReason([shelved1926, proposedRow], { nowMs: EVENING });
  assert.ok(reason, "two clauses, and the waiting one must not swallow the other");
  assert.match(reason as string, /#2107/, "it is the review clause that fired, and it names the pull request");
  assert.doesNotMatch(reason as string, /is IN BUILD/);
});

test("#2241 (3): a row's own wait does not excuse its pull request's CHANGES_REQUESTED", () => {
  const both = { ...proposedRow, body: "Not-before: 2099-01-01" };
  assert.ok(inBuildReason([both], { nowMs: EVENING }), "a reviewer has asked for changes: owed work, whatever date the row carries");
  assert.match(inBuildReason([both], { nowMs: EVENING }) as string, /#2107/);
});

test("#2241: two held rows, one waiting and one not -- the refusal names the one NOT waiting", () => {
  const owed = { ...shelved1926, number: 2002, body: "" };
  const reason = inBuildReason([shelved1926, owed], { nowMs: EVENING });
  assert.match(reason as string, /#2002 is IN BUILD/);
  assert.doesNotMatch(reason as string, /#1926 is IN BUILD/);
});

test("#2241 (4): the refusal that still fires says which clause fired and what would clear it", () => {
  const reason = inBuildReason([{ ...shelved1926, body: "Not-before: 2026-09-24T01:30:00Z" }], { nowMs: AFTER_THE_RUN }) as string;
  assert.match(reason, /#1926 is IN BUILD/, "the clause that fired");
  assert.match(reason, /WAITING on something no commit of yours can hasten/, "the way out this row adds");
  for (const condition of [/Not-before: YYYY-MM-DDTHH:MM:SSZ/, /--add-blocked-by <row>/, /answer:<session>/]) {
    assert.match(reason, condition, "all three conditions `waitingOn` reads are NAMED, not only the one that fits");
  }
  assert.match(reason, /reads no such condition on #1926 now/, "and it says what it read, so a wrong reading is visible");
  assert.match(reason, /Finish it, or `decline` it/);
  assert.match(reason, /Delivers: #1926/);
  assert.ok(reason.indexOf("Delivers: #1926") < reason.indexOf("WAITING on something"));
});

test("#2241 (5) FAIL CLOSED: a row that cannot be parsed for a waiting condition REFUSES", () => {
  const unreadable: Record<string, object> = {
    "a time without seconds": { body: "Not-before: 2099-01-01T01:30Z" },
    "a time without its Z": { body: "Not-before: 2099-01-01T01:30:00" },
    "an offset other than UTC": { body: "Not-before: 2099-01-01T01:30:00+01:00" },
    "a date the calendar does not have": { body: "Not-before: 2099-02-31" },
    "a wait written in prose": { body: "Not-before the recapture finishes, roughly Thursday" },
    "no body at all": { body: undefined },
    "a bare `answer:` naming nobody": { body: "", labels: [{ name: "answer:" }] },
    "a blockedBy list the lookup did not carry": { body: "", blockedBy: undefined },
    "a body that is not a string": { body: 42 },
  };
  for (const [name, facts] of Object.entries(unreadable)) {
    assert.ok(inBuildReason([{ ...shelved1926, ...facts } as never], { nowMs: EVENING }), `${name}: unreadable, so it refuses`);
  }
  assert.ok(inBuildReason([{ number: 1926, declaresPaths: true, subIssues: 0, closingPr: undefined }], { nowMs: EVENING }),
    "a row fact set with NONE of the waiting fields is exactly today's B2, unchanged");
  assert.equal(inBuildReason([{ ...shelved1926, body: "Not-before: 2099-01-01T01:30:00Z" }], { nowMs: EVENING }), null);
});

/** A world where `worker-tooling` holds row 1926 with `over` on it, and nothing else is open. */
function shelvedWorld(over: Partial<FakeRow>) {
  const world = fakeWorld();
  heldRow({ world, session: "worker-tooling", number: 1926, over });
  return world;
}

test("#2241: the lookup carries body, labels and blockedBy on the SAME read of the row", () => {
  const body = "## Region\n\n```\nscripts/held.mjs\n```\n\nNot-before: 2099-01-01\n";
  const world = shelvedWorld({ body, labels: ["in-progress", "session:worker-tooling"] });
  const rows = lookupHeldRows("worker-tooling", 2241, dependenciesOf(world));
  assert.equal(rows?.[0].body, body);
  assert.deepEqual(rows?.[0].labels, [{ name: "in-progress" }, { name: "session:worker-tooling" }]);
  assert.deepEqual(rows?.[0].blockedBy, { nodes: [] });
  assert.equal(world.calls.filter((call) => call.startsWith("rowShapeFactsOf")).length, 1,
    "one round trip per held row: a second read of the row would undo #989's measurement (the fields it asks for are `rules-rows.test.ts`'s)");
  assert.equal(inBuildReason(rows ?? []), null, "end to end: a real lookup of a shelved row does not refuse");
});

test("#2241: a lookup that carried a Region but NO wait fields leaves the row in build -- fail closed, end to end", () => {
  const region = "## Region\n\n```\nscripts/held.mjs\n```\n";
  const uncarriedWorld = shelvedWorld({ body: region });
  uncarriedWorld.rules.uncarried.add(1926);
  const uncarried = lookupHeldRows("worker-tooling", 2241, dependenciesOf(uncarriedWorld));
  assert.ok(inBuildReason(uncarried ?? []), "a wait that could not be read is not a wait");
  const carriedWorld = shelvedWorld({ body: region });
  carriedWorld.rows.set(1918, fakeRow(carriedWorld, 1918));
  present(carriedWorld.rows.get(1926), "the waiting row 1926 in the carried world").blockedBy = [1918];
  const carried = lookupHeldRows("worker-tooling", 2241, dependenciesOf(carriedWorld));
  assert.equal(inBuildReason(carried ?? []), null, "and the same row with the blocker CARRIED is the other direction");
});
