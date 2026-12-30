import assert from "node:assert/strict";
import { test } from "node:test";

import type { PlanStep } from "../../../board-view/steps/plan-steps.types.ts";
import type { Entry } from "../../queue-entries-and-outcomes.ts";
import { earlyCompletionComment } from "./early-completion.ts";

const PART_URL = "https://github.com/a11ign/a/pull/15";
const record = (to: number): PlanStep[] => Array.from({ length: to }, (_, i) => ({ step: i + 1, of: 4 }));
const step = (at: number): PlanStep => ({ step: at, of: 4 });

/** The finished run of HEY-1 whose one pull request merged as a part of step 4 after steps 1 to 3, with `over` on top. */
const partRun = (over: Record<string, unknown> = {}): Entry => ({
  ticket: { key: "HEY-1", branch: "admin/hey-1" }, repos: ["a"], plannedRepo: "a", model: "opus", effort: "high", phase: "finished", finishedAt: 0, trackerState: "started",
  outcome: { kind: "ready-pr", prs: [{ repo: "a", url: PART_URL }] }, pullStates: { [PART_URL]: "merged" }, partial: "step 3 of 4",
  declared: { kind: "partial", remains: "step 3 of 4", partOf: step(4), urls: [PART_URL] }, steps: record(3).map((each) => ({ ...each, prs: [] })), ...over,
}) as unknown as Entry;

test("HEY-353: a ticket completed early on a merged part names no finished step and says what remains", () => {
  const comment = earlyCompletionComment(partRun({ partial: "step 1 of 4", declared: { kind: "partial", remains: "step 1 of 4", partOf: step(2), urls: [PART_URL] }, steps: record(1).map((each) => ({ ...each, prs: [] })) }));
  assert.doesNotMatch(comment, /merged as step/);
  assert.match(comment, /Remaining: steps 2 to 4 of 4\./);
});
