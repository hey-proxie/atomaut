/**
 * A closed row still answers who worked it, because GitHub keeps the labeled event after the session label is removed at close.
 * The audit reads the repository's own event log, not GitHub's GraphQL timeline, since the timeline narrows a nested history and its `totalCount`, which no assertion on the response could see.
 * A PR opened after the label change with no session label is a finding, since the arm step copies the row's label onto its PR; before that change, absence says nothing.
 * The listing's `stateReason` is asked of `gh` by the plugin, asserted in `plugins/github/rows/misc-rows.test.ts`, not here.
 * A closing pull request with no `createdAt` must throw, since an empty one would read as the earlier side of the label change and drop out of the count.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { PROVENANCE_REQUIRED_FROM, reportableUnattributable, unattributableClosedRows } from "../../claims/claim-provenance.ts";
import { claimsFromEvents, describeClaims } from "../../claims/claim-provenance/claim-windows.ts";
import { fetchClosedRowEvents } from "../../claims/claim-provenance/closed-row-events.ts";
import { closedRow, fakeProvenance, labelEvent, row } from "../../claims/claim-provenance/fixtures.test.support.ts";
import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

test("THE MUTATION: with the record gone the row is reported unattributable BY NAME, never skipped", () => {
  const rows = [
    row(1, "2026-09-09T14:00:00Z", [labelEvent("labeled", "session:worker-judge", "2026-09-09T13:00:00Z")]),
    row(2, "2026-09-09T14:00:00Z", []),
  ];
  const found = unattributableClosedRows(rows as never, { since: PROVENANCE_REQUIRED_FROM });
  assert.deepEqual(found.map((r) => r.number), [2]);
  assert.match(describeClaims(claimsFromEvents(found[0].events)), /UNATTRIBUTABLE/);
});

test("a row that DOES name its claimant renders the session, the window and no refusal wording", () => {
  const rendered = describeClaims(claimsFromEvents([
    labelEvent("labeled", "session:product-manager", "2026-09-09T12:28:18Z"),
    labelEvent("unlabeled", "session:product-manager", "2026-09-09T13:05:00Z"),
  ] as never));
  assert.equal(rendered,
    "claimed by product-manager from 2026-09-09T12:28:18Z to 2026-09-09T13:05:00Z");
  assert.doesNotMatch(rendered, /UNATTRIBUTABLE/);
});

test("a row closed BEFORE the boundary is out of the gated population, however unattributable", () => {
  const rows = [row(3, "2026-09-08T09:00:00Z", [])];
  assert.deepEqual(unattributableClosedRows(rows as never, { since: PROVENANCE_REQUIRED_FROM }), []);
  assert.deepEqual(unattributableClosedRows(rows as never).map((r) => r.number), [3],
    "and it is still in the census, so the historical count stays visible");
});

test("a row closed AFTER the boundary with no claim event is a finding", () => {
  const rows = [row(4, "2026-09-10T09:00:00Z", [])];
  assert.deepEqual(unattributableClosedRows(rows as never, { since: PROVENANCE_REQUIRED_FROM })
    .map((r) => r.number), [4]);
});

test("#848: a row closed NOT_PLANNED is not reported -- it was never worked", () => {
  const rows = [
    closedRow(798, "2026-09-09T15:04:24Z", "NOT_PLANNED"),
    closedRow(397, "2026-09-09T17:45:30Z", "NOT_PLANNED"),
    closedRow(853, "2026-09-09T17:46:42Z", "COMPLETED"),
  ];

  assert.deepEqual(reportableUnattributable(rows as never, { since: PROVENANCE_REQUIRED_FROM })
    .map((r) => r.number), [853]);

  assert.equal(unattributableClosedRows(rows as never, { since: PROVENANCE_REQUIRED_FROM }).length, 3);
});

test("#848: a row whose stateReason was never read stays reportable", () => {
  const rows = [closedRow(601, "2026-09-09T14:33:49Z")];
  assert.deepEqual(reportableUnattributable(rows as never, { since: PROVENANCE_REQUIRED_FROM })
    .map((r) => r.number), [601], "absent is not NOT_PLANNED -- reading it as such empties the finding");
});

test("#848: NOT_PLANNED reaches the filter through the REAL fetch path -- asked for, and carried", () => {
  fakeProvenance({ closed: [
    { number: 798, closedAt: "2026-09-09T15:04:24Z", stateReason: "NOT_PLANNED" },
    { number: 853, closedAt: "2026-09-09T17:46:42Z", stateReason: "COMPLETED" },
  ] });
  const rows = fetchClosedRowEvents();
  assert.deepEqual(rows.map((r) => [r.number, r.stateReason]), [[798, "NOT_PLANNED"], [853, "COMPLETED"]], "the reason is carried, not rebuilt away");
  assert.deepEqual(reportableUnattributable(rows, { since: PROVENANCE_REQUIRED_FROM }).map((r) => r.number), [853]);
});
