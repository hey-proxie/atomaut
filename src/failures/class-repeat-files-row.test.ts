import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import { FAILURE_CLASSES_PATH, classRowArgv, groupByClass, liveClassRepeatIo, readClassRepeat } from "./class-repeat-program.ts";
import type { TrackerOptions } from "./class-repeat-files-row.types.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { bodyFromArgv, fileRefusalReason } from "../row-file/issue-body-and-region-checks.ts";
import { kindRefusal } from "../row-file/title-kind-and-label-refusals.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRow } from "../plugins/fakes/code-host-rows.ts";

afterEach(() => forgetActivation());

const NOW = Date.parse("2026-10-09T09:00:00Z");
const MINUTE = 60_000;
const REPO = "a11ign/a11ign";
const INDEX = JSON.stringify({ classes: [
  { id: "x", name: "the x failure", guard: "the x detector in CI", guardNote: null },
  { id: "y", name: "the y failure", guard: null, guardNote: "none in force; ordered on #9" },
  { id: "main-red", name: "main is red", guard: null, guardNote: "an event kind" },
] });

const closed = (number: number, labels: string[], agoMs: number): Partial<FakeRow> => ({ number, state: "CLOSED", closedAt: new Date(NOW - agoMs).toISOString(), labels });
const TWO_IN_X = [closed(10, ["class:x"], 5 * MINUTE), closed(11, ["class:x"], MINUTE)];

/** The runner the live tool hands the code host's operations. The fake acts on its world and never calls it. */
const NO_GH = (): string => { throw new Error("the fake code host runs nothing"); };

/** The fake code host in place with `issues` as the rows of its world. `world.labelsCreated` is the labels it was asked to make sure of; `labelFails` makes that refuse. */
function tracker(issues: Partial<FakeRow>[], { labelFails = "" }: TrackerOptions = {}) {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  const { rowsWorld: world } = host;
  for (const issue of issues) world.rows.set(issue.number!, fakeRow(world, issue.number!, issue));
  if (labelFails) world.failures.set("ensureTriageLabel", new Error(labelFails));
  return { run: NO_GH, world };
}

/** Every directory a case makes, removed when the file ends: the run refuses a test file that leaves something in its private TMPDIR. */
const made: string[] = [];
const scratch = (name: string): string => { const directory = mkdtempSync(join(tmpdir(), name)); made.push(directory); return directory; };
after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }); });
test("without a filer the fact is the closed-row fact; without a ledger path no ledger is read", () => {
  const tracked = tracker(TWO_IN_X);
  const fact = readClassRepeat(tracked.run, REPO, { root: "/project", read: () => INDEX, now: NOW });
  assert.deepEqual(Object.keys(fact).toSorted(compareCodeUnits), ["index", "rows"], "no `ledger` and no `filings` key unless asked for");
  const live = liveClassRepeatIo();
  assert.ok(live.ledgerPath?.endsWith("failure-ledger") && live.fileRow && live.statePath?.endsWith("class-repeat-filed.json"), "the live gate has one place to ask for all three");
});

function projectWithIndex(name: string): string {
  const project = scratch(name);
  mkdirSync(join(project, ".agent-org"));
  writeFileSync(join(project, FAILURE_CLASSES_PATH), INDEX);
  return project;
}

function assertFilesRowAccepts(project: string, argv: Parameters<typeof bodyFromArgv>[0]): void {
  const before = process.cwd();
  try {
    process.chdir(project);
    assert.equal(fileRefusalReason(bodyFromArgv(argv)), null, "the body names a Region, an Acceptance and an Open-check that row-file accepts");
  } finally {
    process.chdir(before);
  }
}

test("the body and argv pass row-file's OWN validators, so the filer is not refused for its shape", () => {
  const [group] = groupByClass(JSON.parse(INDEX).classes, [{ number: 10, closedAt: NOW - MINUTE, classes: ["x"] }, { number: 11, closedAt: NOW, classes: ["x"] }]);
  const argv = classRowArgv(group);
  assertFilesRowAccepts(projectWithIndex("class-repeat-files-row-cwd-"), argv);
  assert.equal(kindRefusal(argv), null);
});
