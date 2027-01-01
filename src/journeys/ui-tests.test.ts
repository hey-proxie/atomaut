import assert from "node:assert/strict";
import { test } from "node:test";

import { journeyResultOf } from "./journey-result.ts";
import type { Journey, TestRun, UiMachine } from "./journeys.types.ts";
import { isUiTest, mergedRun, namePatternOf, uiRunOf } from "./ui-tests.ts";

const FILE = "ui/test/a.page.test.ts";
const passing: TestRun = { report: { tests: [{ testPath: "test/a.page.test.ts", fullName: "queues", status: "pass" }], files: [{ testPath: "test/a.page.test.ts", status: "pass" }], unhandledErrors: [] }, output: "" };
const suite: TestRun = { report: { tests: [{ testPath: "src/b.test.ts", fullName: "b", status: "pass" }], files: [], unhandledErrors: [] }, output: "suite" };

const journey: Journey = { id: "J-QUEUE-01", title: "Queue", prerequisites: [], actions: [], outcomes: [], tests: [{ file: FILE, title: "queues" }], paths: [], gaps: [] };

/** The UI's journey is `state` with this `reason` on a machine that `differs`; answers what the machine was asked. */
function assertVerdict(differs: Partial<UiMachine>, state: string, reason: RegExp): string[] {
  const { has, asked } = machine(differs);
  const [found, why] = verdictOf(uiRunOf([FILE], has));
  assert.equal(found, state);
  assert.match(why, reason);
  return asked;
}

/** A machine with everything, which notes what it was asked; `differs` takes something away. */
function machine(differs: Partial<UiMachine> = {}) {
  const asked: string[] = [];
  const has: UiMachine = {
    isInstalled: true, hasChromium: true,
    build: () => { asked.push("build"); return null; },
    run: (files) => { asked.push(`run ${files.join(" ")}`); return passing; },
    ...differs,
  };
  return { has, asked };
}

function verdictOf(run: TestRun): [string, string] {
  const now = { revision: "abc", dirty: false, at: "2027-01-01T00:00:00.000Z" };
  const { state, reason } = journeyResultOf(journey, { run, previous: undefined, now, changedSince: () => false, isFaulted: false });
  return [state, reason];
}

test("a UI test is one under ui/", () => {
  assert.deepEqual([FILE, "src/journeys/ui-tests.test.ts"].map(isUiTest), [true, false]);
});

const naming = (file: string, title: string): Journey => ({ ...journey, tests: [{ file, title }] });

test("only the UI's named tests are matched, each by its whole name with its groups, its marks read as text", () => {
  const pattern = namePatternOf([naming(FILE, "a group > saves (once) at $width px?"), naming(FILE, "queues"), naming("src/b.test.ts", "the suite's")]);
  assert.deepEqual(["a group > saves (once) at $width px?", "queues"].map((name) => pattern.test(name)), [true, true]);
  const others = ["a group > saves once at $width px", "saves (once) at $width px?", "not a group > saves (once) at $width px?", "queues twice", "never queues", "the suite's"];
  assert.deepEqual(others.filter((name) => pattern.test(name)), []);
});

test("the UI is built and its files are run from its folder, and their results are named from the repository's root", () => {
  const { has, asked } = machine();
  const run = uiRunOf([FILE], has);
  assert.deepEqual(asked, ["build", "run test/a.page.test.ts"]);
  assert.deepEqual(verdictOf(run), ["passed", ""]);
});

test("without the UI's packages or Chromium its journeys are skipped with that reason, and nothing is built or run", () => {
  assert.deepEqual(assertVerdict({ isInstalled: false }, "skipped", /^ui\/test\/a\.page\.test\.ts: the UI's packages are not installed/), []);
  assert.deepEqual(assertVerdict({ hasChromium: false }, "skipped", /^ui\/test\/a\.page\.test\.ts: Chromium is not installed/), []);
});

test("a UI that does not build, a run with no report and an error no test owns each fail the UI's journeys", () => {
  assertVerdict({ build: () => "no such page" }, "failed", /the UI did not build: no such page/);
  assertVerdict({ run: () => ({ report: null, output: "killed" }) }, "failed", /wrote no report: killed/);
  assertVerdict({ run: () => ({ report: { tests: [], files: [], unhandledErrors: [{ message: "boom" }] }, output: "" }) }, "failed", /unhandled error: boom/);
});

test("the suite's run and the UI's are read as one, and with no report from the suite there is none", () => {
  const skipped = uiRunOf([FILE], machine({ hasChromium: false }).has);
  const both = mergedRun(suite, uiRunOf([FILE], machine().has));
  assert.deepEqual(both.report?.tests.map(({ testPath }) => testPath), ["src/b.test.ts", FILE]);
  assert.deepEqual(both.report?.files.map(({ testPath }) => testPath), [FILE]);
  assert.equal(verdictOf(mergedRun(suite, skipped))[0], "skipped");
  const none: TestRun = { report: null, output: "suite broke" };
  assert.equal(mergedRun(none, passing), none);
  assert.equal(mergedRun(suite, none), suite);
});
