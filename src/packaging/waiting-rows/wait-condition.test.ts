/**
 * `packages/agent-org/src/holds/wait-condition.ts` and its wiring, #2996: A DECLARED WAIT NAMES THE CONDITION IT WAITS FOR, AND THE TICK RE-READS IT.
 *
 * THE INCIDENT, REPLAYED (the chairman, 2026-10-02): the freeze ended at 06:50Z and four hours later `hold:ceo` was still on #2988/#2990 while twelve sessions
 * sat idle, because `holdersOf` and `NOT_STARTABLE` read a declared wait as proof of health. The positive control is that PR: `hold:ceo`, `Waiting-for: closed #2867`,
 * #2867 CLOSED. Every "is excused" below is only worth anything because that one is NOT.
 *
 * THE LITERALS ARE WRITTEN OUT, 4 HOURS AND 30 MINUTES, and `the constants are the row's` pins them to the exports in ONE place: a test built from the constant
 * moves with it, so moving N by one would leave it green.
 *
 * MUTATION, run by hand 2026-10-02 and recorded on the row, each restored byte-identical (`diff` of a copy): `conditionHolds` ALWAYS FALSE turns 10 of 30 red -- the positive
 * control, the exemption's trip, the end-to-end tick, the truth table and the per-kind cases that need a true condition -- and `the SAME fixture ... OPEN` stays green; ALWAYS TRUE turns
 * 10 red, the "unresolved is excused" ones among them. Each direction breaks the tests that assert its own half and no wiring test that does not read a condition.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { WAIT_FIELDS, WAIT_STATES, WAIT_MARKER, MANUAL_WAIT_HOURS, STALE_WAIT_GRACE_MINUTES, parseWaits, conditionHolds, waitItemOf, waitFieldsOf, staleWaits, bareWaits, manualWaits, setterOf } from "../../holds/wait-condition.ts";
import { holdReasonOf, holdExcused } from "../../pulls/pr-hold-state.ts";
import { waitWithoutReasonReading } from "../../org-health/overdue-readings.ts";
import { staleWaitOrders, refFactOf } from "../../work-gate/org-health/wait-reads-and-hold-lifts.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Facts, RepositoryWait } from "./wait-condition.test.types.ts";
import type { GateOrder } from "../index.types.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";

const NO_LAB_JOBS: StandIn = ({ file }) => (file === "ps" ? { stdout: "" } : undefined);
after(standInForFile(NO_LAB_JOBS));

afterEach(() => forgetActivation());

const MINUTE_MS = 60_000;

const HOUR_MS = 3_600_000;

const NOW = Date.parse("2026-10-02T11:00:00Z");

const ISO = (ms: number) => new Date(ms).toISOString();

const closed2867: Facts = { items: { "#2867": { state: "closed", labels: [], resolvedAt: NOW - 4 * HOUR_MS, changedAt: NOW - 4 * HOUR_MS } } };

const open2867: Facts = { items: { "#2867": { state: "open", labels: [], resolvedAt: null, changedAt: NOW - HOUR_MS } } };

const marker = (lines: string, at: number) => ({ author: { login: "a11ign-ai-workers" }, createdAt: ISO(at), body: `${WAIT_MARKER}\nHeld by \`ceo\`.\n${lines}` });

/**
 * The #2988 shape: held by ceo, red ONLY on the hold's own two jobs since three hours ago, opened by the shared account.
 *
 * @param comments the PR's comments, the wait markers among them
 * @param extra fields that replace the PR's defaults
 */
const heldPr = (comments: unknown[], extra: Record<string, unknown> = {}) => ({
  number: 2988, headRefOid: "24b0e94f00000000", isDraft: false, headRefName: "agent/some-slug", labels: [{ name: "hold:ceo" }], closingIssuesReferences: [],
  author: { login: "a11ign-ai-workers" }, body: "", comments, updatedAt: ISO(NOW - 5 * HOUR_MS),
  statusCheckRollup: ["deliberateRefusals", "gate"].map((name) => ({ name, status: "COMPLETED", conclusion: "FAILURE", startedAt: ISO(NOW - 3 * HOUR_MS - MINUTE_MS), completedAt: ISO(NOW - 3 * HOUR_MS) })),
  ...extra,
});

function assertRoundTrips(text: string): void {
  const [wait] = parseWaits(`Waiting-for: ${text}`);
  assert.equal(wait.text, text);
  assert.ok(WAIT_STATES.includes(wait.state), `${text} is read as ${wait.state}`);
}

test("the grammar's item states are the four #2996 names, and each round-trips through parseWaits (the release states are #4005's, in wait-release-states.test.ts)", () => {
  assert.deepEqual([...WAIT_STATES].slice(0, 4), ["closed", "merged", "labelled", "unlabelled"]);
  for (const text of ["closed #2867", "merged owner/repo#40", "labelled hold:ceo #12", "unlabelled needs:chairman a/b#7"]) {
    assertRoundTrips(text);
  }
  assert.deepEqual(parseWaits("## Waiting-for: merged a/b#5").map((w) => [w.state, (w as RepositoryWait).repo, (w as RepositoryWait).number]), [["merged", "a/b", 5]]);
});

test("a body QUOTING the grammar in prose, inline, as a block quote or in a fence declares nothing; the real line beside them is read", () => {
  const body = [
    "Use `Waiting-for: closed #1` like so, or write Waiting-for: closed #4 in a sentence.",
    "> Waiting-for: closed #3",
    "```",
    "Waiting-for: closed #2",
    "```",
    "~~~md",
    "Waiting-for: closed #6",
    "~~~",
  ].join("\n");
  assert.deepEqual(parseWaits(body), [], "POSITIVE CONTROL is the next assertion: the parser reads a real line");
  assert.deepEqual(parseWaits(`${body}\nWaiting-for: closed #9`).map((w) => w.text), ["closed #9"]);
});

test("a value outside the grammar is KEPT as unreadable, never dropped and never a pass", () => {
  for (const text of ["soon", "closed", "closed #x", "labelled needs:chairman", "open #5", "closed #5 and #6"]) {
    assert.deepEqual(parseWaits(`Waiting-for: ${text}`), [{ state: "unreadable", text }], text);
  }
  assert.deepEqual(parseWaits("Waiting-for:   "), [], "an empty value is no declaration at all");
  assert.deepEqual(parseWaits("Waiting-for: manual"), [{ state: "manual", text: "manual" }]);
});

test("conditionHolds: true is the reason gone, false is it standing, null is cannot-say -- and a missing reference is never closed", () => {
  const waitOf = (text: string) => parseWaits(`Waiting-for: ${text}`)[0];
  const facts: Facts = { items: { "#1": { state: "closed", labels: [], resolvedAt: 1, changedAt: 1 }, "#2": { state: "merged", labels: ["x"], resolvedAt: 1, changedAt: 1 },
    "#3": { state: "open", labels: ["hold:ceo"], resolvedAt: null, changedAt: 1 } } };
  assert.equal(conditionHolds(waitOf("closed #1"), facts), true);
  assert.equal(conditionHolds(waitOf("closed #2"), facts), true, "a merged PR is closed");
  assert.equal(conditionHolds(waitOf("closed #3"), facts), false);
  assert.equal(conditionHolds(waitOf("merged #2"), facts), true);
  assert.equal(conditionHolds(waitOf("merged #1"), facts), false, "closed UNMERGED is not merged: the condition cannot come true");
  assert.equal(conditionHolds(waitOf("labelled hold:ceo #3"), facts), true);
  assert.equal(conditionHolds(waitOf("unlabelled hold:ceo #3"), facts), false);
  assert.equal(conditionHolds(waitOf("unlabelled hold:ceo #2"), facts), true);
  assert.equal(conditionHolds(waitOf("closed #404"), facts), null, "an item nobody read");
  assert.equal(conditionHolds(waitOf("closed other/repo#3"), facts), null, "a cross-repository key is its own key");
  assert.equal(conditionHolds(waitOf("manual"), facts), null);
  assert.equal(conditionHolds(parseWaits("Waiting-for: soon")[0], facts), null);
});

test("POSITIVE CONTROL, THE INCIDENT: hold:ceo + `Waiting-for: closed #2867` with #2867 CLOSED is a stale-wait naming the PR, the setter ceo and the field to remove", () => {
  const pr = heldPr([marker("Waiting-for: closed #2867", NOW - 8 * HOUR_MS)]);
  const items = [waitItemOf(pr, "pr")];
  const stale = staleWaits({ items, facts: closed2867, now: NOW });
  assert.equal(stale.length, 1);
  assert.equal(stale[0].item.number, 2988);
  assert.equal(stale[0].setter, "ceo");
  assert.ok(stale[0].remove.some((field) => field.includes("hold:ceo")), "the label is named");
  assert.ok(stale[0].remove.some((field) => field.includes("Waiting-for: closed #2867")), "the declaring line is named");
  assert.equal(stale[0].resolvedAt, NOW - 4 * HOUR_MS);
  const [order] = staleWaitOrders(stale) as GateOrder[];
  assert.equal(order.session, "ceo");
  assert.equal(order.cause, "org-health");
  assert.equal(order.subject, "stale-wait-2988");
  assert.match(order.prompt, /#2988 declares `Waiting-for: closed #2867` and that condition is now TRUE/);
  assert.match(order.prompt, /hold:ceo/);
  assert.equal(holdExcused(pr, { facts: closed2867, now: NOW }), false, "the label no longer excuses it");
});

test("the SAME fixture with #2867 OPEN yields no stale-wait and keeps the hold excused; an unread reference is excused too, never released", () => {
  const pr = heldPr([marker("Waiting-for: closed #2867", NOW - 8 * HOUR_MS)]);
  assert.deepEqual(staleWaits({ items: [waitItemOf(pr, "pr")], facts: open2867, now: NOW }), []);
  assert.equal(holdExcused(pr, { facts: open2867, now: NOW }), true);
  assert.deepEqual(staleWaits({ items: [waitItemOf(pr, "pr")], facts: { items: {} }, now: NOW }), [], "a refused read is an unknown, not a resolution");
  assert.equal(holdExcused(pr, { facts: { items: {} }, now: NOW }), true);
});

test("a `Waiting-for:` line on an item nothing holds is a leftover and stops nothing: it is not stale", () => {
  const row = { number: 7, labels: [{ name: "ready" }], body: "Waiting-for: closed #2867\n" };
  assert.deepEqual(staleWaits({ items: [waitItemOf(row, "row")], facts: closed2867, now: NOW }), []);
});

test("setterOf: the hold's session, else the row's lane owner, else product-manager; lane:any is nobody's", () => {
  assert.equal(setterOf(waitItemOf({ number: 1, labels: ["hold:ceo", "lane:orchestrator"] }, "pr")), "ceo");
  assert.equal(setterOf(waitItemOf({ number: 1, labels: ["lane:orchestrator"] }, "row")), "orchestrator");
  assert.equal(setterOf(waitItemOf({ number: 1, labels: ["lane:any", "blocked"] }, "row")), "product-manager");
  assert.equal(setterOf(waitItemOf({ number: 1, labels: [] }, "row")), "product-manager");
});

test("holdReasonOf: the NEWEST marker is the reason, so a hold taken with none supersedes an older hold's condition", () => {
  const older = marker("Waiting-for: closed #2867", NOW - 9 * HOUR_MS);
  const newer = { ...marker("No condition was named, so nothing says when this hold ends.", NOW - 2 * HOUR_MS) };
  assert.equal(holdReasonOf(heldPr([older])).reason, "until");
  assert.equal(holdReasonOf(heldPr([older, newer])).reason, "none");
  assert.equal(holdReasonOf(heldPr([newer, older])).reason, "none", "by time, not by position");
  const manualHold = heldPr([marker("Waiting-for: manual", NOW - HOUR_MS)]);
  assert.equal(holdReasonOf(manualHold).reason, "manual");
  assert.equal(holdReasonOf(heldPr([], { body: "Waiting-for: merged #5\n" })).reason, "until", "a PR body may carry it");
  const soonHold = heldPr([marker("Waiting-for: soon", NOW)]);
  assert.equal(holdReasonOf(soonHold).reason, "none", "unreadable is no reason");
});

const KIND_CASES: Record<string, Record<string, unknown>> = {
  "Not-before": { body: "Not-before: 2026-10-03T18:27:56Z\n" },
  "Fleet-hold-until": { body: "Fleet-hold-until: 2026-10-03T18:27:56Z\n" },
  "hold:*": { labels: [{ name: "hold:ceo" }] },
  "answer:*": { labels: [{ name: "answer:ceo" }] },
  "blocked": { labels: [{ name: "blocked" }] },
  "parked": { labels: [{ name: "parked" }] },
  "blockedBy": { blockedBy: { nodes: [{ number: 2972, state: "OPEN" }] } },
};

const SELF_CLEARS: Record<string, boolean> = { "Not-before": true, "Fleet-hold-until": true, "hold:*": false, "answer:*": false, "blocked": false, "parked": false, "blockedBy": true };

test("the wait-field set is pinned, and a kind added without a case is red", () => {
  assert.deepEqual(WAIT_FIELDS.map((f) => f.kind).toSorted(compareCodeUnits), Object.keys(KIND_CASES).toSorted(compareCodeUnits), "add a case to KIND_CASES for the new kind");
  assert.deepEqual(Object.fromEntries(WAIT_FIELDS.map((f) => [f.kind, f.selfClears])), SELF_CLEARS);
});

for (const { kind, selfClears } of WAIT_FIELDS) {
  test(`wait field \`${kind}\` ${selfClears ? "CLEARS ITSELF and never needs a condition" : "does NOT clear itself and needs one"}`, () => {
    const raw = { number: 50, updatedAt: ISO(NOW - 5 * HOUR_MS), body: "", ...KIND_CASES[kind] } as Record<string, unknown>;
    const item = waitItemOf(raw, "row");
    assert.ok(waitFieldsOf(item, NOW).some((f) => f.kind === kind), "the gate reads the field");
    const bare = bareWaits({ items: [item], now: NOW });
    assert.equal(bare.length, selfClears ? 0 : 1, selfClears ? "a clock or an edge is never bare" : "no condition, quiet 5 h: wait-without-reason");
    const declared = waitItemOf({ ...raw, body: `${String(raw.body)}Waiting-for: closed #2867\n` }, "row");
    assert.deepEqual(bareWaits({ items: [declared], now: NOW }), [], "with a readable condition it is not bare");
    assert.equal(staleWaits({ items: [declared], facts: closed2867, now: NOW }).length, 1, "and a true condition while the field stands is stale");
    assert.equal(staleWaits({ items: [declared], facts: open2867, now: NOW }).length, 0);
  });
}

test("a clock already in the past is not a wait field", () => {
  assert.deepEqual(waitFieldsOf(waitItemOf({ number: 1, body: "Not-before: 2026-10-01\nFleet-hold-until: 2026-10-01T00:00:00Z\n" }, "row"), NOW), []);
});

test("`Waiting-for: soon` is wait-without-reason, never a pass; `manual` is counted and not bare", () => {
  const soon = waitItemOf(heldPr([], { body: "Waiting-for: soon\n" }), "pr");
  const bare = bareWaits({ items: [soon], now: NOW });
  assert.equal(bare.length, 1);
  assert.deepEqual(bare[0].fields, ["hold:ceo"]);
  const reading = waitWithoutReasonReading({ now: NOW, bare });
  assert.equal(reading.status, "tripped");
  assert.match(reading.detail, /#2988 \(hold:ceo, quiet 5 h\)/);
  assert.deepEqual(staleWaits({ items: [soon], facts: closed2867, now: NOW }), [], "and it is never read as resolved");
  const manual = waitItemOf(heldPr([], { body: "Waiting-for: manual\n" }), "pr");
  assert.deepEqual(bareWaits({ items: [manual], now: NOW }), []);
  assert.equal(manualWaits({ items: [manual, soon], now: NOW }), 1);
});

const bareAt = (quietSince: number | null) => [{ item: waitItemOf({ number: 9 }, "row"), fields: ["blocked"], quietSince }];

test("wait-without-reason: quiet 3 h is clear, 5 h trips, an undated item is unknown and a refused read is unknown", () => {
  assert.equal(waitWithoutReasonReading({ now: NOW, bare: bareAt(NOW - 3 * HOUR_MS) as never }).status, "clear");
  assert.equal(waitWithoutReasonReading({ now: NOW, bare: bareAt(NOW - 4 * HOUR_MS + 1) as never }).status, "clear");
  assert.equal(waitWithoutReasonReading({ now: NOW, bare: bareAt(NOW - 4 * HOUR_MS) as never }).status, "tripped");
  assert.equal(waitWithoutReasonReading({ now: NOW, bare: bareAt(null) as never }).status, "unknown");
  assert.equal(waitWithoutReasonReading({ now: NOW, bare: null }).status, "unknown");
});

test("the constants are the row's: 4 hours and 30 minutes", () => {
  assert.equal(MANUAL_WAIT_HOURS, 4);
  assert.equal(STALE_WAIT_GRACE_MINUTES, 30);
});

test("refFactOf: merged_at tells a merge from a close, and a state it does not know is null", () => {
  assert.equal(refFactOf({ state: "closed", merged_at: ISO(NOW), closed_at: ISO(NOW - HOUR_MS), updated_at: ISO(NOW), labels: [{ name: "a" }] })?.state, "merged");
  assert.equal(refFactOf({ state: "closed", merged_at: null, closed_at: ISO(NOW - HOUR_MS), updated_at: ISO(NOW), labels: [] })?.resolvedAt, NOW - HOUR_MS);
  assert.deepEqual(refFactOf({ state: "open", updated_at: ISO(NOW), labels: [{ name: "a" }] }), { state: "open", labels: ["a"], resolvedAt: null, changedAt: NOW });
  assert.equal(refFactOf({ state: "weird" }), null);
});
