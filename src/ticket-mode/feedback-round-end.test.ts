// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure functions over what was read
/** module: HEY-83 -- which rounds' `reviewed` is checked, and which blocked pull requests a round did nothing for */
import { test } from "node:test";
import assert from "node:assert/strict";
import { answersFeedback, type BlockedPull, disputed, stoppedRoundReason, stoppedRoundStop, unanswered } from "./feedback-round-end.ts";
import type { Entry } from "./queue/queue-entries-and-outcomes.ts";

const entry = (fields: Partial<Entry>): Entry => fields as Entry;
const pull: BlockedPull = { url: "https://github.com/x/y/pull/7", head: "13bcfd82aaaa", blockedAt: 10, review: "Blocker: no records.", replies: 0, reviewerLooksAgain: false, standingOff: false };

test("HEY-83: a round on feedback, on changed Decisions or on a person's ask is checked; an approval's round and a planner's or stand-off's round are not", () => {
  assert.deepEqual([{ feedback: "f" }, { asked: true }, { decisions: true }].map((fields) => answersFeedback(entry(fields))), [true, true, true]);
  assert.equal(answersFeedback(entry({})), false);
  const notChecked: Partial<Entry>[] = [{ standoff: { stage: "worker" } as Entry["standoff"] }, { standoff: { stage: "planner" } as Entry["standoff"] }, { capRound: {} as Entry["capRound"], review: [] }];
  assert.deepEqual(notChecked.map((fields) => answersFeedback(entry({ feedback: "f", ...fields }))), [false, false, false]);
});

test("HEY-83: a block from before the round with no reply, no stand-off and nothing for the reviewer to look at is unanswered", () => {
  assert.deepEqual(unanswered([pull], 20), [pull]);
  assert.deepEqual(unanswered([{ ...pull, blockedAt: 25 }, { ...pull, replies: 1 }, { ...pull, reviewerLooksAgain: true }, { ...pull, standingOff: true }], 20), []);
});

test("HEY-83: the reason names each pull request and its short head, and quotes its finding when there is one", () => {
  const said = "The feedback round ended with no new push and no reply, and the reviewer still requests changes on x/y #7 at `13bcfd82`.";
  assert.equal(stoppedRoundReason([pull, { ...pull, review: null }]), `${said}\n\n> Blocker: no records.\n\n${said}`);
});

const dispute = { line: "Disputes a decision: the plan keeps the 200 KB limit.", url: "https://github.com/x/y/pull/7#issuecomment-9" };
const asked = { ...pull, replies: 1, dispute };

test("HEY-245: a block from before the round whose newest reply disputes a decision is disputed, unless a stand-off holds it", () => {
  assert.deepEqual(disputed([asked], 20), [asked]);
  assert.deepEqual(disputed([{ ...asked, blockedAt: 25 }, { ...asked, standingOff: true }, pull], 20), []);
  assert.deepEqual(disputed([{ ...asked, reviewerLooksAgain: true }], 20).length, 1, "a description edit does not hide the question");
});

test("HEY-245: a dispute is asked in these words: the line, the comment and the finding, under contradicts", () => {
  assert.deepEqual(stoppedRoundStop([asked], 20), {
    reason: `The worker asks for a decision on x/y #7 at \`13bcfd82\`: ${dispute.line}\n\nIts reply: ${dispute.url}\n\n> Blocker: no records.`, escalation: "contradicts",
  });
});

test("HEY-245: a review with no text quotes no finding, and a long line is cut at 600 characters", () => {
  const long = `Disputes a decision: ${"x".repeat(700)}`;
  const { reason } = stoppedRoundStop([{ ...asked, review: null, dispute: { ...dispute, line: long } }], 20) ?? { reason: "" };
  assert.equal(reason, `The worker asks for a decision on x/y #7 at \`13bcfd82\`: ${long.slice(0, 600)}…\n\nIts reply: ${dispute.url}`);
});

test("HEY-245: disputed pull requests come first, then the unanswered ones with today's words, and the escalation holds when any is disputed", () => {
  const stop = stoppedRoundStop([{ ...pull, url: "https://github.com/x/y/pull/8" }, asked], 20);
  assert.equal(stop?.escalation, "contradicts");
  assert.ok(stop?.reason.startsWith("The worker asks for a decision on x/y #7"), stop?.reason);
  assert.ok(stop?.reason.includes("\n\nThe feedback round ended with no new push and no reply, and the reviewer still requests changes on x/y #8"), stop?.reason);
  assert.deepEqual(stoppedRoundStop([{ ...pull, url: "https://github.com/x/y/pull/8" }], 20), { reason: stoppedRoundReason([{ ...pull, url: "https://github.com/x/y/pull/8" }]) });
  assert.equal(stoppedRoundStop([{ ...asked, blockedAt: 25 }], 20), null);
});
