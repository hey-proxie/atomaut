import assert from "node:assert/strict";
import { test } from "node:test";

import { isNotice } from "../pull-reading/board-notices.ts";
import { heldAfter } from "./held.ts";
import type { Held, HeldPull, HeldRecord, NoticeDue } from "./index.types.ts";
import { endedNoticeOf, isNoticeDue, NOTICE_RETRY_MS, noticeOf } from "./notice.ts";
import { ROUND_OWED_MS } from "./review-look.ts";

const URL = "https://github.com/o/r/pull/1";
const AT = Date.parse("2027-01-01T14:04:00Z");
const WAITS = { line: "waits for a free place for its round (red checks), queued 14:03Z", detail: ": 1st in line", action: "The board lifts the hold itself: nothing to do here." };
const held = (over: Partial<Held> = {}): Held => ({ url: URL, key: "A-1", since: AT, waits: WAITS, ...over });
const posted = (record: HeldRecord): HeldRecord => Object.fromEntries(Object.entries(record).map(([url, each]) => [url, { ...each, posted: each.notice }]));
const due = (each: HeldPull, at: Partial<NoticeDue> = {}) => isNoticeDue(each, { now: AT, canEdit: true, ...at });

test("HEY-679: the comment says since when and what for, with no place in line, and asks nobody for a round", () => {
  assert.equal(noticeOf(AT, WAITS), "<!-- board-hold -->\nHeld by the board since 14:04Z. It waits for a free place for its round (red checks), queued 14:03Z. The board lifts the hold itself: nothing to do here.");
  assert.equal(noticeOf(AT, { line: "its worker is at work on red checks", action: "x." }), "<!-- board-hold -->\nHeld by the board since 14:04Z. Its worker is at work on red checks. x.");
  assert.equal(endedNoticeOf(AT), "<!-- board-hold -->\nThe board's hold ended at 14:04Z.");
  for (const text of [noticeOf(AT, WAITS), endedNoticeOf(AT)]) assert.equal(isNotice(text), true);
});

test("HEY-679: a hold is posted once, edited when what it waits for changes, and closed when it lifts", () => {
  const first = heldAfter({}, [held()], AT);
  assert.equal(first[URL].waits, `${WAITS.line}: 1st in line`);
  assert.equal(due(first[URL]), true);
  const said = posted(first);
  const moved = heldAfter(said, [held({ waits: { ...WAITS, detail: ": 2nd in line" } })], AT + 1000);
  assert.equal(due(moved[URL]), false, "a place in line is not worth an edit");
  const changed = heldAfter(said, [held({ waits: { line: "waits for its checks at 564cac6", action: "x." } })], AT + 1000);
  assert.equal(due(changed[URL]), true);
  assert.equal(due(changed[URL], { canEdit: false }), false, "a host that cannot edit posts the start only");
  const ended = heldAfter(said, [], AT + 60_000);
  assert.equal(ended[URL].notice, endedNoticeOf(AT + 60_000));
  assert.equal(due(ended[URL], { canEdit: false }), true, "and the end");
  assert.deepEqual(heldAfter(ended, [], AT + 120_000), ended, "the end keeps its time");
  assert.deepEqual(heldAfter(first, [], AT), {}, "a hold never said is dropped without a word");
});

test("HEY-679: a hold with no time of its own keeps the time it was first seen, and one taken again starts anew", () => {
  const first = heldAfter({}, [held({ since: undefined })], AT);
  assert.equal(heldAfter(first, [held({ since: undefined })], AT + 5000)[URL].since, AT);
  const again = heldAfter(heldAfter(posted(first), [], AT + 5000), [held({ since: undefined })], AT + 9000);
  assert.equal(again[URL].since, AT + 9000);
  assert.equal(again[URL].endedAt, undefined);
});

test("HEY-679: a comment that could not be posted is tried again at the next change, or after 10 minutes", () => {
  const record = heldAfter({}, [held()], AT)[URL];
  const failed = { ...record, failed: { notice: record.notice, at: AT } };
  assert.equal(due(failed, { now: AT + NOTICE_RETRY_MS - 1 }), false);
  assert.equal(due(failed, { now: AT + NOTICE_RETRY_MS }), true);
  assert.equal(due({ ...failed, notice: "another" }, { now: AT + 1 }), true);
});

test("HEY-679: a hold taken again, as a refused label is on every pass, keeps its time, so its comment is not edited", () => {
  const said = posted(heldAfter({}, [held()], AT));
  const again = heldAfter(said, [held({ since: AT + 60_000 })], AT + 60_000);
  assert.equal(again[URL].since, AT);
  assert.equal(due(again[URL], { now: AT + 60_000 }), false);
});

test("HEY-679: what the next look settles is not written for a minute", () => {
  const unsettled = held({ waits: { line: "waits for a round that is not queued: the board has not read the review yet", action: "x.", unsettled: true } });
  const first = heldAfter({}, [unsettled], AT);
  const later = heldAfter(first, [unsettled], AT + 30_000);
  assert.equal(due(later[URL], { now: AT + ROUND_OWED_MS - 1 }), false);
  assert.equal(due(later[URL], { now: AT + ROUND_OWED_MS }), true);
  assert.equal(heldAfter(later, [held()], AT + 40_000)[URL].unsettledAt, undefined);
});
