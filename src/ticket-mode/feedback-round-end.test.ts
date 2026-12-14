// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure functions over what was read
/** module: HEY-83 -- which rounds' `reviewed` is checked, and which blocked pull requests a round did nothing for */
import { test } from "node:test";
import assert from "node:assert/strict";
import { answersFeedback, type BlockedPull, stoppedRoundReason, unanswered } from "./feedback-round-end.ts";
import type { Entry } from "./queue/queue-entries-and-outcomes.ts";

const entry = (fields: Partial<Entry>): Entry => fields as Entry;
const pull: BlockedPull = { url: "https://github.com/x/y/pull/7", head: "13bcfd82aaaa", blockedAt: 10, review: "Blocker: no records.", replies: 0, reviewerLooksAgain: false, standingOff: false };

test("HEY-83: a round on feedback, on changed Decisions or on a person's ask is checked; an approval's round and a stand-off's worker round are not", () => {
  assert.deepEqual([{ feedback: "f" }, { asked: true }, { decisions: true }].map((fields) => answersFeedback(entry(fields))), [true, true, true]);
  assert.equal(answersFeedback(entry({})), false);
  assert.equal(answersFeedback(entry({ feedback: "f", standoff: { stage: "worker" } as Entry["standoff"] })), false);
});

test("HEY-83: a block from before the round with no reply, no stand-off and nothing for the reviewer to look at is unanswered", () => {
  assert.deepEqual(unanswered([pull], 20), [pull]);
  assert.deepEqual(unanswered([{ ...pull, blockedAt: 25 }, { ...pull, replies: 1 }, { ...pull, reviewerLooksAgain: true }, { ...pull, standingOff: true }], 20), []);
});

test("HEY-83: the reason names each pull request and its short head, and quotes its finding when there is one", () => {
  const said = "The feedback round ended with no new push and no reply, and the reviewer still requests changes on x/y #7 at `13bcfd82`.";
  assert.equal(stoppedRoundReason([pull, { ...pull, review: null }]), `${said}\n\n> Blocker: no records.\n\n${said}`);
});
