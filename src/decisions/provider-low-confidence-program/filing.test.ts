import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { bodyFromArgv } from "../../row-file/issue-body-and-region-checks/filing-arguments.ts";
import type { ConfidenceReading } from "../provider-confidence.types.ts";
import type { FilerOptions, FilingIo, IoOptions, RefusedOutcome, SkippedOutcome, TrackedRow, TrackerOptions } from "../provider-low-confidence.types.ts";
import { fileLowConfidence } from "./filing.ts";
import { CLASS_ID, improvementTitle } from "./improvement-row.ts";
import { DAY, decisions, HOUR, LOW, NOW, readingOf,REPO, TWO_LOW } from "./low-confidence.test.support.ts";

afterEach(() => forgetActivation());

const ON = new Set(["model-routing"]);
const io = ({ tracked, fileRow, uses = ON }: IoOptions): FilingIo =>
  ({ uses, run: tracked.run, repo: REPO, fileRow: fileRow.fileRow });

/**
 * Files the low questions of a reading with the tracker and filer given, and answers what each came to.
 * @param reading the decision log's reading for the window
 * @param options the tracker, the filer and the uses switched on
 */
const fileWith = (reading: ConfidenceReading, options: IoOptions) => fileLowConfidence(reading, io(options));

function filer({ refuse = "" }: FilerOptions = {}) {
  const argvs: string[][] = [];
  const fileRow = (argv: string[]) => {
    argvs.push(argv);
    if (refuse) throw Object.assign(new Error("Command failed: row-file\nsecond line"), { stderr: `\n${refuse}\nsecond line\n` });
    return `warning: a line before the url\nhttps://github.com/${REPO}/issues/${5000 + argvs.length - 1}\n`;
  };
  return { fileRow, argvs };
}

/**
 * A tracker: the fake code host in place with `rows` as the rows of its world that carry the class label, OPEN and CLOSED alike, as the code host lists them.
 * `world.calls` is what the code host was asked to read, and `world.labelsCreated` the label the filing made sure of. The `run` it hands the filing is the
 * runner the live tool would hand the code host: the fake acts on its world and never calls it, so it throws if it ever is.
 * @param rows the tracked rows that carry the class label
 * @param options the listing's options
 * @param options.listFails when set, the listing refuses with this message
 */
function tracker(rows: TrackedRow[], { listFails = "" }: TrackerOptions = {}) {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  const { rowsWorld: world } = host;
  for (const row of rows) world.rows.set(row.number, fakeRow(world, row.number, { title: row.title, state: row.state as "OPEN" | "CLOSED", closedAt: row.closedAt, labels: [`class:${CLASS_ID}`] }));
  if (listFails) world.failures.set("labelledRowsOf", new Error(listFails));
  const run = (): string => { throw new Error("the fake code host runs nothing"); };
  return { run, world };
}
const openRow = (question: string, number = 4800): TrackedRow =>
  ({ number, title: improvementTitle({ use: "model-routing", question }), state: "OPEN", closedAt: null });
const closedRow = (closedAt: number): TrackedRow =>
  ({ number: 4700, title: improvementTitle({ use: "model-routing", question: "score" }), state: "CLOSED", closedAt: new Date(closedAt).toISOString() });

test("ONE row is filed for a low question, and it names the question, its share, its mean and median, the window and the method", () => {
  const fakeTracker = tracker([]);
  const fakeFiler = filer();
  const outcomes = fileLowConfidence(readingOf(LOW), io({ tracked: fakeTracker, fileRow: fakeFiler }));
  assert.deepEqual(outcomes, { "model-routing/score": { filed: "#5000" } });
  assert.deepEqual(fakeTracker.world.labelsCreated, [`class:${CLASS_ID}`], "the class label was made sure of before the row was filed");
  assert.equal(fakeFiler.argvs.length, 1);
  const body = bodyFromArgv(fakeFiler.argvs[0]) as string;
  assert.match(body, /model-routing\/score/);
  assert.match(body, /10 of 24 decisions \(42%\)/);
  assert.match(body, /mean confidence of 0\.7\d and a median of 0\.9/);
  assert.match(body, /2026-10-09T08:00:00\.000Z and 2026-10-10T08:00:00\.000Z/);
  for (const part of ["`what`, `not_for` and `examples`", "`levels`", "closed rows", "MAX_STATE_BYTES", "`confidence` page"]) assert.ok(body.includes(part), `the method names ${part}`);
  assert.ok(fakeFiler.argvs[0].includes(`class:${CLASS_ID}`), "carries the class label");
  assert.ok(!fakeFiler.argvs[0].includes("--kind"), "an improvement is not a defect, so it owes no Class: line");
});

test("two low questions file two rows, and a question that is not low files none", () => {
  const fakeFiler = filer();
  const outcomes = fileLowConfidence(readingOf([...TWO_LOW, ...decisions("model-routing", "mechanical", { total: 30, held: 1 })]), io({ tracked: tracker([]), fileRow: fakeFiler }));
  assert.deepEqual(Object.keys(outcomes).toSorted((a, b) => Number(a > b) - Number(a < b)), ["model-routing/score", "model-routing/subsystems"]);
  assert.deepEqual(fakeFiler.argvs.map((argv) => argv[argv.indexOf("--title") + 1]).toSorted((a, b) => Number(a > b) - Number(a < b)), [improvementTitle({ use: "model-routing", question: "score" }), improvementTitle({ use: "model-routing", question: "subsystems" })]);
});

test("NO SECOND ROW while one is open: the open row's question is skipped and its neighbour is still filed", () => {
  const fakeFiler = filer();
  const outcomes = fileWith(readingOf(TWO_LOW), { tracked: tracker([openRow("score")]), fileRow: fakeFiler });
  assert.deepEqual(outcomes["model-routing/score"], { skipped: "#4800 is open for it" });
  assert.deepEqual(outcomes["model-routing/subsystems"], { filed: "#5000" });
  assert.equal(fakeFiler.argvs.length, 1);
  assert.deepEqual(fileWith(readingOf(LOW), { tracked: tracker([]), fileRow: filer() }), { "model-routing/score": { filed: "#5000" } });
});

test("a row open for ANOTHER question, or a closed one from before the window, does not hold this question back", () => {
  const fakeFiler = filer();
  const rows = [openRow("subsystems"), closedRow(NOW - 3 * DAY)];
  assert.deepEqual(fileWith(readingOf(LOW), { tracked: tracker(rows), fileRow: fakeFiler }), { "model-routing/score": { filed: "#5000" } });
});

test("a row that CLOSED inside the window holds the question back, because the window still holds the decisions that made it low", () => {
  const fakeFiler = filer();
  const outcomes = fileWith(readingOf(LOW), { tracked: tracker([closedRow(NOW - 2 * HOUR)]), fileRow: fakeFiler });
  assert.match((outcomes["model-routing/score"] as SkippedOutcome).skipped, /#4700 closed inside the window/);
  assert.equal(fakeFiler.argvs.length, 0);
});

test("a tracker that cannot be read files nothing: not seeing an open row is not seeing none", () => {
  const fakeFiler = filer();
  const outcomes = fileLowConfidence(readingOf(LOW), io({ tracked: tracker([], { listFails: "HTTP 502" }), fileRow: fakeFiler }));
  assert.match((outcomes["model-routing/score"] as RefusedOutcome).refused, /no open row could be ruled out: HTTP 502/);
  assert.equal(fakeFiler.argvs.length, 0);
});

test("a listing that filled its limit is refused, never read as the whole", () => {
  const many = Array.from({ length: 200 }, (_, i) => openRow(`other-${i}`, 100 + i));
  const fakeFiler = filer();
  const outcomes = fileLowConfidence(readingOf(LOW), io({ tracked: tracker(many), fileRow: fakeFiler }));
  assert.match((outcomes["model-routing/score"] as RefusedOutcome).refused, /limit/);
  assert.equal(fakeFiler.argvs.length, 0);
});

test("a refusal by row-file is that question's `refused`, its first non-empty stderr line, and the next run tries again", () => {
  const fakeFiler = filer({ refuse: "row-file: REFUSING to file -- a title an open row already has" });
  const outcomes = fileLowConfidence(readingOf(LOW), io({ tracked: tracker([]), fileRow: fakeFiler }));
  assert.deepEqual(outcomes, { "model-routing/score": { refused: "row-file: REFUSING to file -- a title an open row already has" } });
});

test("NO PROVIDER, NO FILING, NO NOISE: with no use switched on, nothing is filed and gh is not asked anything", () => {
  const fakeTracker = tracker([]);
  const fakeFiler = filer();
  assert.deepEqual(fileWith(readingOf(TWO_LOW), { tracked: fakeTracker, fileRow: fakeFiler, uses: new Set() }), {});
  assert.deepEqual([fakeTracker.world.calls, fakeTracker.world.labelsCreated], [[], []], "the code host was not touched");
  assert.equal(fakeFiler.argvs.length, 0);
  const outcomes = fileWith(readingOf(TWO_LOW), { tracked: tracker([]), fileRow: filer() });
  assert.equal(Object.keys(outcomes).length, 2);
});

test("a use that is switched off is not filed even when another is on, and an empty reading asks gh nothing", () => {
  const fakeTracker = tracker([]);
  const fakeFiler = filer();
  const lines = [...decisions("wake-triage", "route", { total: 30, held: 20 }), ...decisions("model-routing", "score", { total: 30, held: 2 })];
  assert.deepEqual(fileWith(readingOf(lines), { tracked: fakeTracker, fileRow: fakeFiler }), {});
  assert.deepEqual([fakeTracker.world.calls, fakeTracker.world.labelsCreated], [[], []], "no candidate of an on use, so the tracker is not read");
  const onlyWake = fileWith(readingOf(lines), { tracked: tracker([]), fileRow: filer(), uses: new Set(["wake-triage"]) });
  assert.deepEqual(Object.keys(onlyWake), ["wake-triage/route"]);
  assert.deepEqual(fileWith(readingOf([]), { tracked: fakeTracker, fileRow: fakeFiler }), {});
});
