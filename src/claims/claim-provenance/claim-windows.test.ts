/** Claim windows from label events, and the event log they are parsed from. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { claimsFromEvents, labelEventsByIssue, parseEventLines } from "./claim-windows.ts";
import { labelEvent, line } from "./fixtures.test.support.ts";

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
