/**
 * `src/holds/wait-condition.ts`, `src/queue/unpark-satisfied.ts` and signal 9 of `src/org-health.ts`, #4230: A PARKED ROW IS A WAIT THE STALL SIGNALS READ.
 *
 * THE INCIDENT, REPLAYED (the chairman's root cause 3, 2026-10-08): #4090 was `parked` on a free-text wait. `waitFieldsOf` did not list `parked`, so the stale-wait signal
 * (8) and the wait-without-reason signal (9) never looked at it, `unpark-satisfied` left it "untouched, a different defect", and `org-health` repaired its LABELS (`backlog`
 * plus `parked`) without asking whether the wait was real. It then sat ten hours on a met wait. The positive control is that row's body at 09:37Z and again at 10:22Z.
 *
 * EVERY "is quiet" BELOW IS ONLY WORTH ANYTHING BECAUSE THE FIRST TEST IS NOT: a correct park (an open condition, a future date, an open edge, the chairman's brief) is
 * asserted quiet against the same reading that names the free-text one.
 *
 * MUTATION, run by hand 2026-10-08 and recorded on the row, each restored byte-identical (`diff` of a copy): `waitFieldsOf` never reporting `parked` turns the naming tests
 * red and leaves the quiet ones green; `fieldsNeedingAReason` never excusing a park turns every "correct park is quiet" test red and leaves the naming ones green.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PARKED_LABEL, WAIT_FIELDS, bareWaits, staleWaits, waitFieldsOf, waitItemOf } from "../../holds/wait-condition.ts";
import { SIGNALS } from "../../org-health/thresholds.ts";
import { orgHealthOrders } from "../../org-health/fleet-build-readings.ts";

const HOUR_MS = 3_600_000;
const EARLY_CLOCK = Date.parse("2026-10-08T09:37:00Z");
const LATE_CLOCK = Date.parse("2026-10-08T10:22:00Z");

/** #4090's body at 09:37Z: a wait in free text, which no line of the grammar can read. */
const FREE_TEXT_BODY = "## What it is\n\nWaiting-for: the corpus capture to finish, then somebody to look\n";

const row = (extra: Record<string, unknown> = {}) => ({
  number: 4090, labels: [{ name: "backlog" }, { name: "parked" }], body: FREE_TEXT_BODY, updatedAt: new Date(EARLY_CLOCK).toISOString(), ...extra,
});
const waits = (raw: Record<string, unknown>, now: number) => bareWaits({ items: [waitItemOf(raw, "row")], now });

const closedRef = { items: { "#4000": { state: "closed" as const, labels: [], resolvedAt: EARLY_CLOCK - HOUR_MS, changedAt: EARLY_CLOCK - HOUR_MS } } };

test("`parked` is a wait field that does not clear itself", () => {
  assert.deepEqual(WAIT_FIELDS.find((f) => f.kind === PARKED_LABEL), { kind: "parked", selfClears: false });
  const item = waitItemOf(row(), "row");
  assert.deepEqual(waitFieldsOf(item, EARLY_CLOCK), [{ kind: "parked", label: "parked" }]);
});

test("NEGATIVE CONTROL: the other reasons a park carries each excuse it -- a future date, an open edge, the chairman's brief", () => {
  const future = row({ body: "Not-before: 2026-10-20T00:00:00Z\n" });
  const edge = row({ body: "", blockedBy: { nodes: [{ number: 4000, state: "OPEN" }] } });
  const chairman = row({ body: "BRIEF for the chairman\n", labels: [{ name: "parked" }, { name: "needs:chairman" }] });
  for (const parked of [future, edge, chairman]) assert.deepEqual(waits(parked, LATE_CLOCK), [], JSON.stringify(parked.labels));
});

test("a park that names a `Not-before:` the gate can read stays excused AFTER the date, which is `unpark-satisfied`'s to act on, not a park without a reason", () => {
  assert.deepEqual(waits(row({ body: "Not-before: 2026-10-01\n" }), LATE_CLOCK), []);
});

test("a true condition on a parked row that still stands is a stale wait, and it names the `parked` label to remove", () => {
  const stale = staleWaits({ items: [waitItemOf(row({ body: "Waiting-for: closed #4000\n" }), "row")], facts: closedRef, now: LATE_CLOCK });
  assert.equal(stale.length, 1);
  assert.ok(stale[0].remove.some((r) => r.includes("`parked` label")));
});

test("the state-label repair no longer says `parked` REPLACES `backlog` unconditionally: it says to read the wait first", () => {
  const [order] = orgHealthOrders([{ signal: SIGNALS.STATE_LABEL, status: "tripped", discriminator: "state-label@x", detail: "1 row" }] as never);
  assert.match(order.prompt, /`parked` ONLY while its wait is real: READ the wait first/);
  assert.doesNotMatch(order.prompt, /`parked` and `epic` REPLACE/);
});
