// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions; nothing is spawned and no network is reached
/** module: HEY-406 -- the record of the Decisions entries the board wrote for the record alone, and a ticket's description without them */
import { retryWriter } from "../outside-calls/failed-retry.ts";
import { shownEntry } from "../queue-view/queue-view.ts";
import { decisionsChangeSince } from "../pool-reviewers/reviewer-start-attempts.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import { reviewBriefText } from "../worker-files/review-brief.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import type { Ticket } from "../ticket-source/source.ts";
import { boardRecordsOf, changeApartFromRecords, isSameApartFromRecords, withBoardRecord, withoutBoardRecords } from "./board-records.ts";

const ARM = "Arm https://github.com/o/r/pull/1 at abc: green.";
const BODY = "## Problem\n\nStuck.";
const HEADING = "## Decisions (the chairman, 2026-12-25)";

test("HEY-406: a heading that keeps nothing goes with its entry, and one with another entry stays", () => {
  assert.equal(withoutBoardRecords(`${BODY}\n\n${HEADING}\n\n* **Decision:** ${ARM}\n`, [ARM]), BODY);
  assert.equal(withoutBoardRecords(`${BODY}\n\n${HEADING}\n\n* **Decision:** ${ARM}\n* **Decision:** Arm the retry path too.\n`, [ARM]), `${BODY}\n\n${HEADING}\n\n* **Decision:** Arm the retry path too.`);
});

test("HEY-406: an entry matches by its whole text, links read as their words, and not when a person added words to it", () => {
  const linked = ARM.replace("https://github.com/o/r/pull/1", "[https://github.com/o/r/pull/1](<https://github.com/o/r/pull/1>)");
  assert.equal(withoutBoardRecords(`${BODY}\n\n${HEADING}\n\n- **Decision:** ${linked}\n`, [ARM]), BODY);
  const added = `${HEADING}\n\n* **Decision:** ${ARM}\n  And rename it.\n`;
  assert.equal(withoutBoardRecords(added, [ARM]), added.trim());
});

test("HEY-406: a fenced look-alike stays, and with no record the description is returned as it is", () => {
  const fenced = `\`\`\`\n* **Decision:** ${ARM}\n\`\`\``;
  assert.equal(withoutBoardRecords(fenced, [ARM]), fenced);
  assert.equal(withoutBoardRecords("a\n\n\n\nb\n", []), "a\n\n\n\nb\n");
});

test("HEY-406: an edit outside the recorded entry is still a change: a blank line in a fence, or a hard break", () => {
  const armed = (body: string): string => `${body}\n\n${HEADING}\n\n* **Decision:** ${ARM}\n`;
  for (const [before, after] of [["```\na\n\n\nb\n```", "```\na\n\nb\n```"], ["one  \ntwo", "one\ntwo"]]) assert.equal(isSameApartFromRecords(armed(before), armed(after), [ARM]), false, before);
});

test("HEY-406: an entry taken from between two others, or from a section before another, leaves no trace", () => {
  const notes = "## Notes\n\nMore.";
  assert.equal(withoutBoardRecords(`${HEADING}\n\n* **Decision:** Keep.\n* **Decision:** ${ARM}\n\n${notes}`, [ARM]), `${HEADING}\n\n* **Decision:** Keep.\n\n${notes}`);
  assert.equal(withoutBoardRecords(`${BODY}\n\n${HEADING}\n\n* **Decision:** ${ARM}\n\n${notes}`, [ARM]), `${BODY}\n\n${notes}`);
});

test("HEY-406: the comparisons leave recorded entries out of both texts", () => {
  const armed = `${BODY}\n\n${HEADING}\n\n* **Decision:** ${ARM}\n`;
  assert.equal(changeApartFromRecords(BODY, armed, [ARM]), null);
  assert.equal(isSameApartFromRecords(BODY, armed, [ARM]), true);
  assert.equal(isSameApartFromRecords(BODY, armed, undefined), false);
});

test("HEY-406: a text is kept once on the run of its ticket, and a ticket with no run keeps nothing", () => {
  const queue = enqueue(emptyQueue(3), [{ key: "HEY-1" } as Ticket], { choice: { model: "opus", effort: "high" }, now: 1 });
  const once = withBoardRecord(queue, "HEY-1", ARM);
  assert.equal(withBoardRecord(once, "HEY-1", ARM), once);
  assert.deepEqual(boardRecordsOf(once, "HEY-1"), [ARM]);
  assert.equal(withBoardRecord(queue, "HEY-9", ARM), queue);
});

test("HEY-406: a review brief names no change, and a reviewer is told of none, for a recorded entry", () => {
  const armed = `${BODY}\n\n${HEADING}\n\n* **Decision:** ${ARM}\n`;
  const ticket = { key: "HEY-1", title: "t", url: "u", description: armed } as Ticket;
  const brief = reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: [], resumed: true, previous: ticketReadOf({ description: BODY }, 0), read: ticketReadOf({ description: armed }, 1), boardRecords: [ARM] });
  assert.doesNotMatch(brief, /Decisions changed|changed since your last round/);
  const held = { ticket, boardRecords: [ARM] } as unknown as Entry;
  assert.deepEqual(decisionsChangeSince({ at: 0, body: "", decisions: "" }, held), []);
});

test("HEY-406: a run's own page is not sent the record", () => {
  const entry = { ticket: { key: "HEY-1" }, boardRecords: [ARM] } as unknown as Entry;
  assert.equal("boardRecords" in shownEntry(entry), false);
});

test("HEY-406: the record goes on each Grill of the ticket, with or without a run of its own", () => {
  const grill = (id: string, ticket: string) => ({ id, ticket, startedFrom: "d" });
  const queue = { entries: [], writers: [grill("g1", "HEY-1"), grill("g2", "HEY-2")] } as unknown as Queue;
  const once = withBoardRecord(queue, "HEY-1", ARM);
  assert.deepEqual(once.writers?.map((run) => run.boardRecords), [[ARM], undefined]);
  assert.equal(withBoardRecord(once, "HEY-1", ARM), once, "a text recorded twice is kept once");
});

test("HEY-406: a failed Grill queued again keeps its record, since it keeps the text it started from", () => {
  const failed = { id: "g1", request: "Grill HEY-1", mode: "grill", ticket: "HEY-1", startedFrom: "d", failure: "crashed", phase: "finished", tickets: [] };
  const queue = withBoardRecord({ entries: [], writers: [failed] } as unknown as Queue, "HEY-1", ARM);
  assert.deepEqual(retryWriter(queue, "g1", 1).queue.writers?.at(-1)?.boardRecords, [ARM]);
});
