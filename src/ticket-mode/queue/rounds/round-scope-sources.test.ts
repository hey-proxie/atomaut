/** HEY-694: every source of a round's feedback names its pull request, which is what a round's scope is worked out from. A new source gets a case here. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { blockRoundLine } from "../../board-view/pull-reviews/stale-block.ts";
import { CONTROL, EMULATOR } from "../../merge-holds/round-scope-fixture.ts";
import { finish as checkStepAnswer } from "../../pool-checks/pool-checks/step-answer.ts";
import { briefOf } from "../../pool-merge-queue/pool-merge-queue/round-briefs.ts";
import { hintedReviewerWord } from "../../pool-reviewers/pool-reviewers.ts";
import { feedbackSince } from "../../pool-settle/pool-outcome.ts";
import { acceptanceRoundLine } from "../../review-blocks/block.ts";
import { standoffPlannerFeedback, standoffWorkerFeedback } from "../../round-limits/standoff-words.ts";
import { conflictLine } from "../../worker-files/worker-files.ts";
import { pullsNamedIn } from "./round-scope.ts";
import type { FeedbackSource } from "./round-scope-sources.types.ts";

const blocked = { fault: "acceptance" as const, command: "pnpm test", reason: "no file", at: 0 };
const pull = { url: CONTROL, read: { state: "open", base: "main", conflicting: true, feedbackAt: 2, authors: ["a"], failing: [], head: "c1" } } as unknown as Parameters<typeof briefOf>[0];
const removal = { at: "2027-01-01T20:00:00Z", reason: "conflict" };
const failed = { kind: "fix", rearms: 0, willRearm: false, seen: { removal, failure: null, jobs: [], prior: undefined } } as unknown as Parameters<typeof briefOf>[1];
const conflicted = { kind: "conflict", removal } as unknown as Parameters<typeof briefOf>[1];
const check = { name: "suite", readable: true, lines: ["boom"], infrastructure: null, detailsUrl: null };
const step = { do: "round", own: [check], infrastructure: [{ ...check, infrastructure: "a runner was lost" }], record: { head: "c1" } };
/** What red checks say, as a round is queued with it: its lines joined, since a quoted log line names nothing by itself. */
const checkLines = () => checkStepAnswer({ entry: { ticket: { description: "" } }, url: CONTROL, outside: [{ name: "lint" }], step } as unknown as Parameters<typeof checkStepAnswer>[0]).lines.join("\n");
const standoff = { url: CONTROL, head: "c1", review: null, reasons: "r", reply: null, decisions: null, stage: "open" as const };

const SOURCES: Readonly<Record<string, FeedbackSource>> = {
  "new review feedback and a conflict": () => [feedbackSince([pull], 1) ?? undefined],
  "a conflict with the base": () => [conflictLine(CONTROL, "main")],
  "red checks": () => [checkLines()],
  "a removal from the merge queue": () => [briefOf(pull, failed, []).feedback, briefOf(pull, conflicted, []).conflict],
  "a blocked acceptance": () => [acceptanceRoundLine(CONTROL, blocked)],
  "missing paperwork": () => [acceptanceRoundLine(CONTROL, { ...blocked, misses: ["a"] })],
  "a stale block": () => [blockRoundLine({ url: CONTROL, head: "c1" } as Parameters<typeof blockRoundLine>[0])],
  "a stand-off": () => [standoffPlannerFeedback(standoff), standoffWorkerFeedback(standoff), standoffPlannerFeedback({ ...standoff, contested: true })],
};

for (const [source, lines] of Object.entries(SOURCES)) {
  test(`HEY-694: the feedback of ${source} names its pull request`, () => {
    const said = lines();
    assert.ok(said.length > 0);
    for (const line of said) assert.deepEqual(pullsNamedIn(line ?? "", [EMULATOR, CONTROL]), [CONTROL], line);
  });
}

test("HEY-694: the feedback of the reviewer's word names its pull request", async () => {
  const context = {
    reviewer: {}, reviewerReposts: new Map(), reviewerResumed: new Set(),
    codeHost: { readReviewState: async () => ({ head: "c1", reviews: [{ author: "a11ign-reviewer", state: "CHANGES_REQUESTED", commit: "c1", at: 1 }] }) },
  } as unknown as Parameters<typeof hintedReviewerWord>[0];
  const { lines } = await hintedReviewerWord(context, [CONTROL]);
  assert.equal(lines.length, 1);
  assert.deepEqual(pullsNamedIn(lines[0], [EMULATOR, CONTROL]), [CONTROL]);
});
