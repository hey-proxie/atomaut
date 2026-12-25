// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure functions over what was read
/** module: HEY-83 -- which rounds' `reviewed` is checked, and which blocked pull requests a round did nothing for */
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAnsweringFeedback, stoppedRoundReason, stoppedRoundStop, unanswered } from "./feedback-round-end.ts";
import type { BlockedPull } from "./feedback-round-end.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

const entry = (fields: Partial<Entry>): Entry => fields as Entry;
const pull: BlockedPull = { url: "https://github.com/x/y/pull/7", head: "13bcfd82aaaa", blockedAt: 10, review: "Blocker: no records.", replies: 0, isReviewerLookingAgain: false, standingOff: false };

test("HEY-83: a round on feedback, on changed Decisions or on a person's ask is checked; an approval's round and a planner's or stand-off's round are not", () => {
  assert.deepEqual([{ feedback: "f" }, { asked: true }, { decisions: true }].map((fields) => isAnsweringFeedback(entry(fields))), [true, true, true]);
  assert.equal(isAnsweringFeedback(entry({})), false);
  const notChecked: Partial<Entry>[] = [{ standoff: { stage: "worker" } as Entry["standoff"] }, { standoff: { stage: "planner" } as Entry["standoff"] }, { capRound: {} as Entry["capRound"], review: [] }];
  assert.deepEqual(notChecked.map((fields) => isAnsweringFeedback(entry({ feedback: "f", ...fields }))), [false, false, false]);
});

test("HEY-83: a block from before the round with no reply, no stand-off and nothing for the reviewer to look at is unanswered", () => {
  assert.deepEqual(unanswered([pull], 20), [pull]);
  assert.deepEqual(unanswered([{ ...pull, blockedAt: 25 }, { ...pull, replies: 1 }, { ...pull, isReviewerLookingAgain: true }, { ...pull, standingOff: true }], 20), []);
});

test("HEY-83: the reason names each pull request and its short head, and quotes its finding when there is one", () => {
  const said = "The feedback round ended with no new push and no reply, and the reviewer still requests changes on x/y #7 at `13bcfd82`.";
  assert.equal(stoppedRoundReason([pull, { ...pull, review: null }]), `${said}\n\n> Blocker: no records.\n\n${said}`);
});

test("HEY-83: a round is a person's for the pull requests it did nothing for alone, and for none when it answered them all", () => {
  const answered = { ...pull, url: "https://github.com/x/y/pull/8", replies: 1 };
  assert.equal(stoppedRoundStop([pull, answered], 20), stoppedRoundReason([pull]));
  assert.equal(stoppedRoundStop([answered], 20), null);
});
