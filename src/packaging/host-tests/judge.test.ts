/** HEY-474: a failed, skipped or missing test is red, and so is a run that left something behind. The events and listings are given: no program starts. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { judgeRun } from "../../../scripts/host-tests/judge.ts";
import type { FileRun, TestEvent } from "../../../scripts/host-tests/judge.types.ts";
import { findLeftovers } from "../../../scripts/host-tests/leftovers.ts";
import type { Listings } from "../../../scripts/host-tests/leftovers.types.ts";
import report from "../../../scripts/host-tests/reporter.ts";
import { runGroup } from "../../../scripts/host-tests/run.ts";

const FILE = "/repo/src/a.host.test.ts";
const passed = (name: string, more: Partial<TestEvent> = {}): TestEvent => ({ outcome: "test:pass", name, nesting: 0, type: "test", ...more });
const run = (events: TestEvent[], status: number | null = 0): FileRun => ({ file: FILE, status, events });

test("a run whose tests all passed is green", () => {
  const tests = [passed("one", { skip: false }), passed("a suite", { type: "suite" })];
  assert.deepEqual(found(tests), []);
});

const found = (events: TestEvent[], status: number | null = 0): string[] => judgeRun(run(events, status));

test("a failed test is red, named", () => {
  const broke = passed("broke", { outcome: "test:fail" });
  assert.deepEqual(found([passed("one"), broke], 1), ["a.host.test.ts: failed: broke", "a.host.test.ts: the run ended with exit 1"]);
  assert.deepEqual(found([passed("one")], null), ["a.host.test.ts: the run ended with a signal"]);
});

test("a skipped or todo test is red", () => {
  const left = passed("left", { skip: "no docker" });
  const later = passed("later", { todo: true });
  assert.deepEqual(found([passed("one"), left]), ["a.host.test.ts: skipped: left (no docker)"]);
  assert.deepEqual(found([passed("one"), later]), ["a.host.test.ts: skipped: later (true)"]);
});

test("a file that ran no test is red, whether the runner reports the file itself, a suite or nothing", () => {
  const itself = passed("src/a.host.test.ts");
  const suite = passed("a suite", { type: "suite" });
  for (const events of [[], [itself], [suite]]) assert.deepEqual(found(events), ["a.host.test.ts: no test ran"]);
});

test("only the runner's own entry for the file is left out: a test at nesting 0 whose name is the end of the file's path and holds .test.", () => {
  const realOnes = [passed("src/a.host.test.ts", { nesting: 1 }), passed("src/b.host.test.ts"), passed("ts"), passed("")];
  for (const real of realOnes) assert.deepEqual(found([real]), []);
  assert.deepEqual(found([passed("one", { todo: false })]), []);
});

const CLEAN: Listings = { units: [], dockerObjects: [], journal: "" };
const line = (entry: Record<string, string>): string => `${JSON.stringify(entry)}\n`;

const OWN = "atomaut-ticket-heytest-1.service";

test("a clean host has no leftover: an inactive unit, another's unit, another project, an info line and a killed scope", () => {
  const units = [{ unit: OWN, active: "inactive" }, { unit: "atomaut-ui.service", active: "active" }];
  const entries: Record<string, string>[] = [
    { USER_UNIT: OWN, PRIORITY: "6", MESSAGE: "Started" },
    { USER_UNIT: "agent-org-run-HEYTEST_1-cmd-2.scope", PRIORITY: "3", MESSAGE: "oom" },
    { USER_UNIT: "atomaut-ui.service", PRIORITY: "3", MESSAGE: "not ours" },
    { USER_UNIT: "heytest.service", MESSAGE: "no priority" },
    { USER_UNIT: "heytest.service", PRIORITY: "4", MESSAGE: "a warning" },
    { MESSAGE: "no unit", PRIORITY: "3" },
  ];
  const journal = entries.map(line).join("");
  assert.deepEqual(findLeftovers({ units, dockerObjects: ["atomaut-monitoring_store vol", " some-container"], journal }), []);
});

test("a live unit, a failed unit, a docker object and each kind of error line are leftovers", () => {
  const units = [{ unit: "agent-org-hosttest.slice", active: "active" }, { unit: OWN, active: "failed" }];
  const entries: Record<string, string>[] = [
    { USER_UNIT: "atomaut-ticket-HEYTEST.service", PRIORITY: "6", MESSAGE_ID: "d9b373ed55a64feb8242e02dbe79a49c", MESSAGE: "Failed with result" },
    { _SYSTEMD_USER_UNIT: "hosttest.service", PRIORITY: "3", MESSAGE: "broke" },
    { UNIT: "heytest-2.service", PRIORITY: "2", MESSAGE: "worse" },
  ];
  const journal = entries.map(line).join("");
  assert.deepEqual(findLeftovers({ units, dockerObjects: ["atomaut-monitoring-idle-12 atomaut-monitoring-idle-12_logs"], journal }), [
    "unit left active: agent-org-hosttest.slice",
    `unit left failed: ${OWN}`,
    "docker object left: atomaut-monitoring-idle-12 atomaut-monitoring-idle-12_logs",
    "error line of atomaut-ticket-HEYTEST.service: Failed with result",
    "error line of hosttest.service: broke",
    "error line of heytest-2.service: worse",
  ]);
});

/** `runGroup` over one file whose run gave `events`, and the `listings` it left: whether it was green, and what it said. */
function groupOf(events: TestEvent[], listings: Listings) {
  const said: string[] = [];
  const isGreen = runGroup({ files: [FILE], runFile: () => run(events), readListings: () => listings, say: (text) => void said.push(text) });
  return { isGreen, said };
}

test("a group is green only when its runs are and nothing is left", () => {
  assert.deepEqual(groupOf([passed("one")], CLEAN), { isGreen: true, said: ["leftovers: no unit, no docker object and no error line left behind"] });
  assert.deepEqual(groupOf([], CLEAN), { isGreen: false, said: ["::error::a.host.test.ts: no test ran", "leftovers: no unit, no docker object and no error line left behind"] });
  const left = groupOf([passed("one")], { ...CLEAN, units: [{ unit: "heytest.service", active: "failed" }] });
  assert.deepEqual(left, { isGreen: false, said: ["::error::leftover: unit left failed: heytest.service"] });
});

test("the reporter writes one line for each test's end and none for another event", async () => {
  const events = (async function* () {
    yield { type: "test:diagnostic", data: {} };
    yield { type: "test:pass", data: { name: "one", nesting: 1, skip: "why", details: { type: "test" } } };
    yield { type: "test:fail", data: { name: "two", todo: true } };
  })();
  const lines = await Array.fromAsync(report(events));
  assert.deepEqual(lines.map((text) => JSON.parse(text)), [{ outcome: "test:pass", name: "one", nesting: 1, skip: "why", type: "test" }, { outcome: "test:fail", name: "two", nesting: 0, todo: true }]);
});
