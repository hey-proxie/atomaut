/**
 * module: a plan step that takes several pull requests (HEY-353): a merged part of the step the run is on queues that step again, and the record of finished steps stays as it is
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import { declare, declaredByBlockerPull } from "../queue/queue-declarations.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { earlyCompletionComment, nextPartRuns, nextStepRuns, queueToContinue } from "../queue/queue-next-step.ts";
import { declarationOf } from "../ticket-source/ticket-references.ts";
import { currentStepOf } from "./plan-steps.ts";
import type { PlanStep } from "./plan-steps.types.ts";
import { afterDeclaredMerge, remainingStepOf } from "./plan-steps/after-merge.ts";
import { partOfStepOf } from "./plan-steps/declaration.ts";
import { reasonOf } from "./run-reason.ts";

const PART_URL = "https://github.com/a11ign/a/pull/15";
const LATER = "https://github.com/a11ign/a/pull/203";
const record = (to: number): PlanStep[] => Array.from({ length: to }, (_, i) => ({ step: i + 1, of: 4 }));
const step = (at: number, of = 4): PlanStep => ({ step: at, of });
const after = (partial: string, part: PlanStep | undefined, to: number) => afterDeclaredMerge({ partial, part }, record(to), 4);

test("HEY-353: a part of the step after the last recorded one is queued again", () => {
  assert.deepEqual(after("step 3 of 4", step(4), 3), { again: step(4) });
  assert.deepEqual(after("step 0 of 4", step(1), 0), { again: step(1) });
  assert.deepEqual(after("the docs are left", step(2), 1), { again: step(2) });
});

test("HEY-353: every other part is answered as if it named none", () => {
  const rows: readonly [string, PlanStep | undefined, number][] = [
    ["step 3 of 4", undefined, 3], ["step 3 of 4", step(3), 3], ["step 3 of 4", step(2), 3], ["step 3 of 5", step(5, 5), 3],
    ["step 4 of 4", step(4), 3], ["step 3 of 2", step(4), 3], ["step 3 of 4", step(4), 0], ["pass 1 of step 4 (repeats)", step(4), 3],
  ];
  for (const [partial, part, to] of rows) assert.deepEqual(after(partial, part, to), after(partial, undefined, to), `${partial}, part ${part?.step}, record ${to}`);
  assert.deepEqual(after("step 3 of 4", step(4), 0), { next: step(4) });
  assert.ok("stalled" in after("step 3 of 4", step(3), 3));
});

test("HEY-353: a run queued as a part of step K is on step K until its own words finish it", () => {
  const continues = { remains: "step 3 of 4", part: step(4) };
  assert.equal(currentStepOf({ continues }), 4);
  assert.equal(currentStepOf({ continues: { remains: "step 0 of 4", part: step(1) } }), 1, "with no step recorded and no step paths");
  assert.equal(currentStepOf({ continues, partial: "step 3 of 4" }), 4);
  assert.equal(currentStepOf({ continues, partial: "step 4 of 4" }), 4);
  assert.equal(currentStepOf({ continues: { remains: "step 0 of 4", part: step(1) }, partial: "step 2 of 4" }), 2);
});

/** The finished run of HEY-1 whose one pull request merged as a part of step 4 after steps 1 to 3, with `over` on top. */
const partRun = (over: Record<string, unknown> = {}): Entry => ({
  ticket: { key: "HEY-1", branch: "admin/hey-1" }, repos: ["a"], plannedRepo: "a", model: "opus", effort: "high", phase: "finished", finishedAt: 0, trackerState: "started",
  outcome: { kind: "ready-pr", prs: [{ repo: "a", url: PART_URL }] }, pullStates: { [PART_URL]: "merged" }, partial: "step 3 of 4",
  declared: { kind: "partial", remains: "step 3 of 4", partOf: step(4), urls: [PART_URL] }, steps: record(3).map((each) => ({ ...each, prs: [] })), ...over,
}) as unknown as Entry;

const queueOf = (entry: Entry): Queue => ({ entries: [entry], max: 3, paused: false, runLog: {} }) as unknown as Queue;

test("HEY-353: the board queues a merged part's step, and a person is pointed at the same step", () => {
  const entry = partRun();
  assert.deepEqual(nextStepRuns(queueOf(entry)), []);
  assert.deepEqual(nextPartRuns(queueOf(entry)).map(({ continues }) => continues), [{ remains: "step 3 of 4", prs: [PART_URL], part: step(4) }]);
  assert.deepEqual(remainingStepOf(entry), step(4));
  assert.match(queueToContinue(entry) ?? "", /queue it to start what remains \(step 4 of 4\)$/);
});

test("HEY-353: a ticket completed early on a merged part names no finished step and says what remains", () => {
  const comment = earlyCompletionComment(partRun({ partial: "step 1 of 4", declared: { kind: "partial", remains: "step 1 of 4", partOf: step(2), urls: [PART_URL] }, steps: record(1).map((each) => ({ ...each, prs: [] })) }));
  assert.doesNotMatch(comment, /merged as step/);
  assert.match(comment, /Remaining: steps 2 to 4 of 4\./);
});

const queuedRun = (phase: string, prs: readonly string[]): Entry => partRun({ phase, partial: undefined, outcome: undefined, pullStates: undefined, declared: undefined, continues: { remains: "step 3 of 4", prs, part: step(4) } });

test("HEY-353: the card of a further part says how many parts merged and that the step is queued, then running, again", () => {
  assert.equal(reasonOf(queuedRun("queued", [PART_URL])).line, "part of step 4 of 4 merged (#15); step 4 queued again");
  assert.equal(reasonOf(queuedRun("queued", [PART_URL, LATER])).line, "2 parts of step 4 of 4 merged (#15, #203); step 4 queued again");
  assert.equal(reasonOf(queuedRun("running", [PART_URL])).line, "part of step 4 of 4 merged (#15); step 4 running again");
});

const read = (url: string, body: string) => ({ url, declaration: declarationOf(body, "HEY-1", DEFAULT_KEYWORDS), partOf: partOfStepOf(body) ?? undefined });
const partBody = (words: string) => `Refs HEY-1\n\nPartial: ${words}\nPart-of: step 1 of 4\n`;

test("HEY-353: a part counts as partial among several pull requests, and its words never read as completing the ticket", () => {
  const completes = "step 0 of 4; the ticket completes when both have merged";
  const bodies = [read(PART_URL, partBody(completes)), read(LATER, partBody("step 0 of 4"))];
  assert.deepEqual(declare(bodies, 2, new Set([PART_URL, LATER])), { kind: "partial", remains: completes, partOf: step(1), urls: [PART_URL, LATER] });
});

test("HEY-353: a sibling that names a step and is no part wins over a part, in either order, and `Closes` over both", () => {
  const part = read(PART_URL, partBody("step 0 of 4"));
  const finisher = read(LATER, "Refs HEY-1\n\nPartial: step 1 of 4\n");
  for (const bodies of [[part, finisher], [finisher, part]]) assert.deepEqual(declare(bodies, 2), { kind: "partial", remains: "step 1 of 4", urls: bodies.map(({ url }) => url) });
  assert.equal(declare([part, read(LATER, "Closes HEY-1\n")], 2).kind, "closes");
});

test("HEY-353: a blocker's merged part does not release the ticket waiting on it", () => {
  assert.deepEqual(declaredByBlockerPull(partBody("step 0 of 4"), "HEY-1", { pullCount: 2, keywords: DEFAULT_KEYWORDS }), { kind: "partial", remains: "step 0 of 4" });
  assert.deepEqual(declaredByBlockerPull("Refs HEY-1\n\nPartial: step 0 of 4\n", "HEY-1", { pullCount: 2, keywords: DEFAULT_KEYWORDS }), { kind: "none" });
});
