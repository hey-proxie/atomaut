/** The closed rows' read, and the floor that refuses a short event log. */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { labelEventsByIssue, parseEventLines } from "./claim-windows.ts";
import { claimsWithNoEvent, fetchClosedRowEvents, parseClosedRows } from "./closed-row-events.ts";
import { fakeProvenance, FIRST_CLOSED, labelEvent, line } from "./fixtures.test.support.ts";

afterEach(() => forgetActivation());

test("a closed-row listing of exactly the limit THROWS -- truncation is indistinguishable from a fit", () => {
  const rows = JSON.stringify([{ number: 1, title: "a", closedAt: "2026-09-09T10:00:00Z" }]);
  assert.throws(() => parseClosedRows(rows, 1), /exactly the requested limit/);
  assert.equal(parseClosedRows(rows, 2).length, 1);
});

test("a closed row missing closedAt THROWS -- the boundary cannot be applied to an unknown time", () => {
  assert.throws(() => parseClosedRows(JSON.stringify([{ number: 1, title: "a" }]), 10),
    /number\/title\/closedAt/);
});

test("THE FLOOR: a live session label whose applying event is absent means the log is SHORT", () => {
  const byNumber = labelEventsByIssue(parseEventLines(line(1, "labeled", { label: "session:a", at: "2026-09-09T10:00:00Z" })));
  assert.deepEqual(claimsWithNoEvent([{ number: 1, labels: ["session:a"] }], byNumber), []);
  assert.deepEqual(claimsWithNoEvent([{ number: 2, labels: ["session:b"] }], byNumber), [2]);
});

test("a row carrying no session label is not held to the floor", () => {
  assert.deepEqual(claimsWithNoEvent([{ number: 3, labels: ["ready"] }], new Map()), []);
});

test("an UNLABELED event does not satisfy the floor -- only the event that APPLIED the label does", () => {
  const byNumber = labelEventsByIssue(parseEventLines(line(4, "unlabeled", { label: "session:a", at: "2026-09-09T10:00:00Z" })));
  assert.deepEqual(claimsWithNoEvent([{ number: 4, labels: ["session:a"] }], byNumber), [4]);
});

test("a failed listing THROWS -- an empty one would audit a population it never read", () => {
  fakeProvenance({ closed: FIRST_CLOSED, refuse: ["closedRowListingTextOf"] });
  assert.throws(() => fetchClosedRowEvents(), /could not list closed rows/);
});

test("a failed event read THROWS -- an empty log would report EVERY closed row unattributable", () => {
  fakeProvenance({ closed: FIRST_CLOSED, refuse: ["labelEventLogTextOf"] });
  assert.throws(() => fetchClosedRowEvents(), /refusing to report every closed row/);
});

test("a row with no events comes back with an empty history rather than being dropped", () => {
  fakeProvenance({ closed: FIRST_CLOSED });
  const rows = fetchClosedRowEvents();
  assert.deepEqual(rows.map((r) => [r.number, r.events.length]), [[1, 0]]);
});

test("THE FLOOR REFUSES THE WHOLE READ, not just the row it noticed on", () => {
  fakeProvenance({ closed: FIRST_CLOSED, events: { 1: [labelEvent("labeled", "ready", "2026-09-09T10:00:00Z")] } });
  assert.throws(() => fetchClosedRowEvents({ openIssues: [{ number: 9, labels: ["session:worker-judge"] }] }), /the log is SHORT/);
});

test("the floor passes when every live claim's applying event is in the log", () => {
  fakeProvenance({ closed: FIRST_CLOSED, events: { 9: [labelEvent("labeled", "session:worker-judge", "2026-09-09T10:00:00Z")] } });
  const rows = fetchClosedRowEvents({ openIssues: [{ number: 9, labels: ["session:worker-judge"] }] });
  assert.equal(rows.length, 1);
});
