/** HEY-26: the board's window over the CI ledger's weekly totals. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import type { DayCi } from "../ci-spend/ledger.types.ts";
import { type CheckRecord, type ChecksFile, closeCheck } from "./checks.ts";
import { parseObserve } from "./observe/spec-parsing.ts";
import { windowEnd } from "./observe/watch-model.ts";
import type { ObserveFacts, ObserveSpec } from "./observe/watch-model.types.ts";
import { watchedSources, watchWindows } from "./observe/window-steps.ts";
import { describeObserve } from "./observe/window-steps/spec-words.ts";
import { afterMergeChecksRefusal, plannedChecks } from "./plan-section.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Tuesday 2026-11-03, the day the release is installed. */
const INSTALLED = Date.parse("2026-11-03T15:00:00Z");
/** Six hours after the Monday the second whole week (2026-11-16) ends: when the runs of its last hours are in the ledger. */
const END = Date.parse("2026-11-23T06:00:00Z");

const spec = (window = "14d"): ObserveSpec => {
  const parsed = parseObserve("ci-total", { pass: "present", window });
  assert.ok(typeof parsed === "object", String(parsed));
  return parsed;
};

const theCheck = (file: ChecksFile) => file.checks["HEY-26#1"];

/** The state and result of the check after its two weeks of `first` and `second` minutes ended. */
function judged(second: number): unknown[] {
  const weeks = factsOf(3200, second);
  const check = theCheck(watchWindows(fileWith(), weeks, END));
  return [check.state, check.result];
}

/** The state, runner and handoff of the check after its two weeks of `first` and `second` minutes ended. */
function handed(first: number, second: number): unknown[] {
  const check = theCheck(watchWindows(fileWith(), factsOf(first, second), END));
  return [check.state, check.runner, check.handedOff];
}

function fileWith(began: number | null = INSTALLED): ChecksFile {
  const check: CheckRecord = { id: "HEY-26#1", key: "HEY-26", url: null, line: "a line", owner: null, runner: "board", listedAt: INSTALLED, state: "open", observe: { spec: spec(), from: INSTALLED, ...(began !== null && { began }) } };
  return { checks: { [check.id]: check } };
}

const day = (weighted: number) => ({ weighted, minutes: weighted, jobs: weighted === 0 ? 0 : 1, heads: ["sha"], byOs: {} }) as unknown as DayCi;

/** The facts, with `over` in them, of a ledger whose first whole week holds `first` weighted minutes and whose second `second`; the install week holds far more, which must not count. */
function factsOf(first: number, second: number, over: Partial<ObserveFacts> = {}): ObserveFacts {
  const days = { "2026-11-03": day(9000), "2026-11-08": day(9000), "2026-11-09": day(first), "2026-11-16": day(second), "2026-11-23": day(9000) };
  return { dependencyTickets: {}, queue: { entries: [] }, reviewOn: () => null, ciLedger: () => ({ since: "2026-11-03", days }), ...over };
}

test("a falling week passes and cites both totals", () => {
  const check = theCheck(watchWindows(fileWith(), factsOf(4000, 3200), END));
  assert.deepEqual([check.state, check.closedBy], ["passed", "board"]);
  assert.equal(check.result, "week of 2026-11-09: 4000 weighted min; week of 2026-11-16: 3200");
});

test("a week that does not fall fails and cites both totals: equal or higher", () => {
  assert.deepEqual(judged(3200), ["failed", "week of 2026-11-09: 3200 weighted min; week of 2026-11-16: 3200"]);
  assert.deepEqual(judged(3300), ["failed", "week of 2026-11-09: 3200 weighted min; week of 2026-11-16: 3300"]);
});

test("a week still running is not compared: the check stays open to the last moment of the second week, though its written window has passed", () => {
  const file = fileWith();
  assert.ok(END - 1 > INSTALLED + 14 * DAY);
  assert.equal(watchWindows(file, factsOf(4000, 3200), END - 1), file);
  const observePart = present(theCheck(file).observe, "the observe part of the file's check");
  assert.equal(windowEnd(observePart), END);
  assert.equal(windowEnd({ spec: spec("31d"), from: INSTALLED, began: INSTALLED }), INSTALLED + 31 * DAY, "a longer written window is kept");
});

test("an empty ledger is never a pass: an empty first week, or an empty second, hands the check to an agent", () => {
  assert.deepEqual(handed(0, 3200), ["open", "agent", "the ledger holds no minutes for the week of 2026-11-09"]);
  assert.deepEqual(handed(4000, 0), ["open", "agent", "the ledger holds no minutes for the week of 2026-11-16"]);
  assert.deepEqual(handed(0, 0), ["open", "agent", "the ledger holds no minutes for the week of 2026-11-09"]);
});

test("the window starts at the install: nothing from the install week counts, and an install on a Monday at 00:00 counts that week", () => {
  const waiting = watchWindows(fileWith(null), factsOf(4000, 3200, { installed: () => false }), INSTALLED - DAY);
  assert.equal(present(theCheck(waiting).observe, "the observe part of the waiting check").began, undefined);
  const begun = watchWindows(waiting, factsOf(4000, 3200, { installed: () => true }), INSTALLED);
  assert.equal(present(theCheck(begun).observe, "the observe part of the begun check").began, INSTALLED);
  const spent = factsOf(4000, 3200);
  assert.equal(theCheck(watchWindows(begun, spent, END)).result, "week of 2026-11-09: 4000 weighted min; week of 2026-11-16: 3200", "the install week's 9000s are in neither total");
  const monday = Date.parse("2026-11-09T00:00:00Z");
  const weeksLater = factsOf(4000, 3200);
  const weeksEnd = monday + 14 * DAY + 6 * HOUR;
  const mondayFile = fileWith(monday);
  assert.equal(theCheck(watchWindows(mondayFile, weeksLater, weeksEnd)).state, "passed");
});

test("a ledger that cannot be read keeps the check until its window ends, then hands it to an agent", () => {
  const unreadable = factsOf(4000, 3200, { ciLedger: () => null });
  const file = fileWith();
  assert.equal(watchWindows(file, unreadable, END - 1), file);
  const check = theCheck(watchWindows(file, unreadable, END));
  assert.equal(check.runner, "agent");
  assert.match(check.handedOff ?? "", /could not read the CI ledger/);
});

test("an unreadable ledger is not handed off when the written 14d have run out and the six hours have not: an install on a Monday at 00:00, the tightest case", () => {
  const monday = Date.parse("2026-11-09T00:00:00Z");
  const file = fileWith(monday);
  const unreadable = factsOf(4000, 3200, { ciLedger: () => null });
  assert.equal(watchWindows(file, unreadable, monday + 14 * DAY + HOUR), file);
  assert.equal(theCheck(watchWindows(file, unreadable, monday + 14 * DAY + 6 * HOUR)).runner, "agent");
});

test("the second week is not judged as it ends: its last runs have six hours to reach the ledger", () => {
  const file = fileWith();
  assert.equal(watchWindows(file, factsOf(4000, 3200), Date.parse("2026-11-23T00:00:00Z")), file);
});

test("a ledger begun after the first week started cannot say what that week cost: the check is handed to an agent, not failed", () => {
  const late = factsOf(1000, 3200);
  assert.ok(hasFeatures(late, "ciLedger"));
  const begun = (since: string) => theCheck(watchWindows(fileWith(), { ...late, ciLedger: () => ({ ...present(late.ciLedger(), "the CI ledger begun late"), since }) }, END));
  assert.deepEqual([begun("2026-11-11").state, begun("2026-11-11").handedOff], ["open", "the ledger began on 2026-11-11, after the week of 2026-11-09 started"]);
  assert.equal(begun("2026-11-09").state, "failed", "begun on its Monday, the week is whole");
});

test("a second week whose jobs all ran self-hosted weighs nothing, and is a fall rather than an empty ledger", () => {
  const facts = factsOf(4000, 0);
  assert.ok(hasFeatures(facts, "ciLedger"));
  const days = { ...present(facts.ciLedger(), "the CI ledger of the facts").days, "2026-11-16": { ...day(0), jobs: 9 } };
  const check = theCheck(watchWindows(fileWith(), { ...facts, ciLedger: () => ({ since: "2026-11-03", days }) }, END));
  assert.deepEqual([check.state, check.result], ["passed", "week of 2026-11-09: 4000 weighted min; week of 2026-11-16: 0"]);
});

test("the sweep reads the ledger only while a ci-total check is open, and Run detail says what is watched", () => {
  assert.deepEqual([...watchedSources(fileWith())], ["ci-total"]);
  const closed = closeCheck(fileWith(), "HEY-26#1", { request: { result: "passed", evidence: "seen", by: "board" }, now: END });
  assert.ok(closed.ok);
  assert.deepEqual([...watchedSources(closed.file)], []);
  assert.equal(describeObserve(spec()), "a fall in the weekly CI total", "no window length: the weeks end later than the written window");
});

const LINE = "Runner: board. Observe: ci-total, two full UTC weeks from the install. Pass: the second week is lower.";
const planWith = (...fields: string[]) => ["## After-merge checks", "", `- \`${LINE}\``, ...["Runner: board", "Observe: ci-total", ...fields, "Evidence: the two weekly totals"].map((field) => `  - ${field}`)].join("\n");

test("the plan check accepts the spec, and refuses a ci-total spec with no window, a short one, an argument or a Pass that is not present", () => {
  const plan = planWith("Pass: present", "Window: 21d");
  assert.equal(afterMergeChecksRefusal([plan], `## Done-when\n\n### After merge\n\n- ${LINE}\n`, []), null);
  const read = plannedChecks([plan]);
  assert.deepEqual("checks" in read ? read.checks[0]?.observe : read, { kind: "ci-total", pass: "present", windowMs: 21 * DAY });
  const refusal = (...fields: string[]) => afterMergeChecksRefusal([planWith(...fields)], `## Done-when\n\n### After merge\n\n- ${LINE}\n`, []) ?? "";
  assert.match(refusal("Pass: present"), /`ci-total`: the window is missing/);
  assert.match(refusal("Pass: present", "Window: 13d"), /shorter than 14d/);
  assert.match(refusal("Pass: absent", "Window: 14d"), /needs `Pass: present`/);
  assert.match(String(parseObserve("ci-total everything", { pass: "present", window: "14d" })), /is not `ci-total`/);
});
