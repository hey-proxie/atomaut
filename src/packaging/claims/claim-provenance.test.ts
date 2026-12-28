/**
 * A closed row still answers who worked it, because GitHub keeps the labeled event after the session label is removed at close.
 * The audit reads the repository's own event log, not GitHub's GraphQL timeline, since the timeline narrows a nested history and its `totalCount`, which no assertion on the response could see.
 * A PR opened after the label change with no session label is a finding, since the arm step copies the row's label onto its PR; before that change, absence says nothing.
 * The listing's `stateReason` is asked of `gh` by the plugin, asserted in `plugins/github/rows/misc-rows.test.ts`, not here.
 * A closing pull request with no `createdAt` must throw, since an empty one would read as the earlier side of the label change and drop out of the count.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import {
  ARM_LABELS_FROM, attributionFor, claimsFromEvents, claimsWithNoEvent, closingPrFromResponse, describeClaims, fetchClosedRowEvents, fetchClosingPullRequest, labelEventsByIssue,
  parseClosedRows, parseEventLines, PROVENANCE_REQUIRED_FROM, reportableUnattributable, unattributableClosedRows,
} from "../../claims/claim-provenance.ts";
import type { ClosedRowListingEntry, LabelEvent } from "../../claims/claim-provenance.types.ts";
import { present } from "../../lib/present.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";

afterEach(() => forgetActivation());

/**
 * The fake code host holding closed rows (`closed`: number, close time and, where a test names it, why it closed) and the repository's label events (`events`, by row number, oldest first), which is what the
 * audit's three reads (the closed listing, the event log and the pull request that closed a row) are rendered from. `refuse` names an operation whose read is refused, as GitHub refuses one.
 */
function fakeProvenance({ closed = [] as Pick<ClosedRowListingEntry, "number" | "closedAt" | "stateReason">[], events = {} as Record<number, LabelEvent[]>, refuse = [] as string[] } = {}) {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  for (const { number, closedAt, stateReason } of closed) {
    world.rows.set(number, fakeRow(world, number, { title: number === 1 ? "a" : `row ${number}`, state: "CLOSED", closedAt }));
    if (stateReason !== undefined) world.misc.stateReasons.set(number, stateReason);
  }
  for (const [number, history] of Object.entries(events)) world.gate.events.set(Number(number), history.map((event) => ({ ...event, actor: null })));
  for (const operation of refuse) world.failures.set(operation, new Error("gh exploded"));
  substituteCodeHost(host);
  return world;
}

const row = (number: number, closedAt: string, events: unknown[] = []) =>
  ({ number, title: `row ${number}`, closedAt, events }) as never;
const labelEvent = (event: LabelEvent["event"], label: string, at: string): LabelEvent => ({ event, label, at });

test("a claim applied and later removed yields the session and the window it was held", () => {
  const claims = claimsFromEvents([
    labelEvent("labeled", "session:worker-judge", "2026-09-09T10:51:34Z"),
    labelEvent("unlabeled", "session:worker-judge", "2026-09-09T11:15:47Z"),
  ] as never);
  assert.deepEqual(claims,
    [{ session: "worker-judge", from: "2026-09-09T10:51:34Z", to: "2026-09-09T11:15:47Z" }]);
});

test("a claim whose label is still on the row has an OPEN window, not an unknown one", () => {
  const claims = claimsFromEvents([labelEvent("labeled", "session:dispatcher", "2026-09-09T09:00:00Z")] as never);
  assert.deepEqual(claims, [{ session: "dispatcher", from: "2026-09-09T09:00:00Z" }]);
});

test("claim, decline, re-claim is TWO windows -- the gap is where another session could have held it", () => {
  const claims = claimsFromEvents([
    labelEvent("labeled", "session:worker-audit", "2026-09-09T08:00:00Z"),
    labelEvent("unlabeled", "session:worker-audit", "2026-09-09T09:00:00Z"),
    labelEvent("labeled", "session:worker-audit", "2026-09-09T11:00:00Z"),
  ] as never);
  assert.equal(claims.length, 2);
  assert.deepEqual(claims.map((c) => c.to), ["2026-09-09T09:00:00Z", undefined]);
});

test("events arriving out of order are ordered by time, not by position", () => {
  const claims = claimsFromEvents([
    labelEvent("unlabeled", "session:worker-config", "2026-09-09T12:00:00Z"),
    labelEvent("labeled", "session:worker-config", "2026-09-09T11:00:00Z"),
  ] as never);
  assert.deepEqual(claims,
    [{ session: "worker-config", from: "2026-09-09T11:00:00Z", to: "2026-09-09T12:00:00Z" }]);
});

test("two sessions on one row keep their own windows rather than merging into one", () => {
  const claims = claimsFromEvents([
    labelEvent("labeled", "session:worker-audit", "2026-09-09T08:00:00Z"),
    labelEvent("labeled", "session:orchestrator", "2026-09-09T08:30:00Z"),
    labelEvent("unlabeled", "session:worker-audit", "2026-09-09T09:00:00Z"),
  ] as never);
  assert.deepEqual(claims.map((c) => [c.session, c.to]),
    [["worker-audit", "2026-09-09T09:00:00Z"], ["orchestrator", undefined]]);
});

test("non-session label events are not claims -- `ready` coming off is not somebody taking the row", () => {
  assert.deepEqual(claimsFromEvents([
    labelEvent("labeled", "backlog", "2026-09-09T08:00:00Z"),
    labelEvent("unlabeled", "ready", "2026-09-09T08:30:00Z"),
  ] as never), []);
});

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

const line = (number: number, event: string, { label, at }: Pick<LabelEvent, "label" | "at">) =>
  JSON.stringify({ number, event, label, at });

test("line-delimited events parse, and blank lines between pages are not events", () => {
  const parsed = parseEventLines(
    `${line(1, "labeled", { label: "session:a", at: "2026-09-09T10:00:00Z" })}\n\n${line(1, "unlabeled", { label: "session:a", at: "2026-09-09T11:00:00Z" })}\n`);
  assert.equal(parsed.length, 2);
});

test("a line that is not JSON THROWS -- skipping it drops a claim and mislabels its row", () => {
  assert.throws(() => parseEventLines("not json"), /was not JSON/);
});

test("events group by issue number, keeping both kinds", () => {
  const grouped = labelEventsByIssue(parseEventLines(
    `${line(7, "labeled", { label: "session:a", at: "2026-09-09T10:00:00Z" })}\n${line(8, "labeled", { label: "ready", at: "2026-09-09T10:00:00Z" })}`));
  assert.deepEqual(grouped.keys().toArray(), [7, 8]);
  assert.equal(present(grouped.get(7), "the events grouped under issue 7")[0].label, "session:a");
});

test("an event missing its issue, label, kind or time THROWS rather than being dropped", () => {
  assert.throws(() => labelEventsByIssue([{ number: 1, event: "labeled", label: "x" }]), /refusing to guess/);
  assert.throws(() => labelEventsByIssue([{ number: 1, event: "assigned", label: "x", at: "t" }]), /refusing to guess/);
});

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

const FIRST_CLOSED = [{ number: 1, closedAt: "2026-09-09T10:00:00Z" }];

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

const closedRow = (number: number, closedAt: string, stateReason?: string) =>
  ({ number, title: `row ${number}`, closedAt, events: [], stateReason });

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

test("#848: #887's shape -- closed by a merged PR from BEFORE #839 -- names the work, not the worker", () => {
  const { verdict, line } = attributionFor({
    number: 894, headRefName: "agent/exhausted-over-a-gap-887", merged: true,
    createdAt: "2026-09-09T16:00:00Z", sessionLabels: [],
  });
  assert.equal(verdict, "work", "a branch name is not an attribution -- and not a finding either");
  assert.match(line, /PR #894 \(agent\/exhausted-over-a-gap-887\)/);
  assert.match(line, /the WORK, not the worker/);
});

test("#848: #853's shape -- no closing PR at all -- is the one that needs a person", () => {
  const { verdict, line } = attributionFor(null);
  assert.equal(verdict, "undeclared");
  assert.match(line, /no merged pull request declared it/);
  assert.doesNotMatch(line, /PR #/, "there is no PR to name, and inventing one would be worse than none");
});

test("#848: a PR armed after #839 carries the worker and IS an attribution", () => {
  const { verdict, line } = attributionFor({
    number: 900, headRefName: "agent/anything-1", merged: true,
    createdAt: ARM_LABELS_FROM, sessionLabels: ["session:worker-capture"],
  });
  assert.equal(verdict, "worker");
  assert.match(line, /session:worker-capture/);
});

test("#848: an UNMERGED closing reference attributes nothing", () => {
  const { verdict } = attributionFor({
    number: 89, headRefName: "agent/never-landed", merged: false,
    createdAt: "2026-09-09T18:00:00Z", sessionLabels: ["session:worker-judge"],
  });
  assert.equal(verdict, "undeclared", "#89 closed unmerged and #79 was closed anyway -- the work never landed");
});

test("#848: a closing-PR response that cannot be parsed THROWS rather than reading as 'nothing closed it'", () => {
  assert.throws(() => closingPrFromResponse("not json", 887), /was not JSON/);
  assert.throws(() => closingPrFromResponse(JSON.stringify({ data: {} }), 887), /had no timeline/);
  assert.equal(closingPrFromResponse(JSON.stringify(
    { data: { repository: { issue: { timelineItems: { nodes: [{ closer: null }] } } } } }, null, 0), 853),
  null, "a hand close has no closer, and that is a fact rather than a failure");
});

test("#848: a PR opened AFTER #839 with no session label is a finding -- there, absence means something", () => {
  const { verdict, line } = attributionFor({
    number: 912, headRefName: "agent/unclaimed-912", merged: true,
    createdAt: ARM_LABELS_FROM, sessionLabels: [],
  });
  assert.equal(verdict, "undeclared");
  assert.match(line, /never claimed through row-claim/);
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

/** The response of the timeline read, whose one closing pull request was created at `createdAt`. */
const closer = (createdAt: unknown) => JSON.stringify({ data: { repository: { issue: { timelineItems: { nodes: [
  { closer: { number: 913, headRefName: "agent/unclaimed-912", merged: true, createdAt, labels: { nodes: [] } } },
] } } } } });

test("#848: a closing PR with no createdAt THROWS -- read as the earlier side of #839 it would leave the finding", () => {
  for (const createdAt of [undefined, null, "", 20_260_910]) {
    assert.throws(() => closingPrFromResponse(closer(createdAt), 912), /no createdAt/, `createdAt ${String(createdAt)}`);
  }
  assert.equal(closingPrFromResponse(closer(ARM_LABELS_FROM), 912)?.createdAt, ARM_LABELS_FROM);
});

test("the pull request that closed a row is read through the code host: its branch, merge, opening time and session labels", () => {
  const world = fakeProvenance({ closed: FIRST_CLOSED });
  world.misc.closingPulls.set(1, { number: 887, headRefName: "agent/row-1", merged: true, createdAt: ARM_LABELS_FROM, labels: ["session:worker-judge", "was-ready"] });
  assert.deepEqual(fetchClosingPullRequest(1), { number: 887, headRefName: "agent/row-1", merged: true, createdAt: ARM_LABELS_FROM, sessionLabels: ["session:worker-judge"] });
});

test("a row no pull request closed reads as `null` -- and a read that was refused THROWS, never `null` (that would report the row undeclared)", () => {
  const world = fakeProvenance({ closed: FIRST_CLOSED });
  assert.equal(fetchClosingPullRequest(1), null, "the twin of the refusal below: the read worked and found no pull request");
  world.failures.set("closingTimelineTextOf", new Error("HTTP 502"));
  assert.throws(() => fetchClosingPullRequest(1), /could not read #1's closing pull request -- refusing to report it as undeclared on a failed read\. HTTP 502/);
});
