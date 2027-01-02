/**
 * HEY-642: the ranking over a fixture, its order worked out by hand.
 *
 * Tickets T-1 to T-6. Reviews: T-1 3, T-2 3, T-3 3, T-4 1, T-5 1, T-6 1. Human minutes: one act is 2 min, and two acts 10 min apart are 12 min.
 * `acceptance` is on T-1, T-2, T-3: minutes 12, 12, 2 against 0, 0, 2, so +12; rounds 3 against 1, so +2; score 3 x 12 = 36.
 * `untested` is on T-1, T-2, T-3, T-4: minutes 12, 12, 2, 0 (median 7) against 0, 2 (median 1), so +6; score 4 x 6 = 24.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { SendBack } from "../paperwork/send-backs.types.ts";
import type { TicketFacts } from "../scorecard/scorecard.types.ts";
import type { Fixture } from "./rank.test.types.ts";
import { rankingOf } from "./rank.ts";
import type { RankInput } from "./rank.types.ts";

const MINUTE = 60_000;
const SINCE = Date.parse("2026-12-01T00:00:00Z");
const UNTIL = Date.parse("2026-12-29T00:00:00Z");
const at = SINCE + 1000 * MINUTE;

const ticket = (key: string, { reviews, minutes }: Fixture): TicketFacts => ({
  ticket: key, repositories: ["o/app"], standing: { kind: "unfinished" }, spends: [{ at, dollars: reviews * 2, isFloor: false, isPriced: true }],
  reviews: Array.from({ length: reviews }, (_, posted) => ({ pr: key, head: "h", verdict: "unconvinced", posted, at })),
  reopenedAt: [], merged: [], blocked: [], firstAt: at, acts: minutes.map((minute) => at + minute * MINUTE), cards: [], replies: [],
});

const TICKETS = [
  ticket("T-1", { reviews: 3, minutes: [0, 10] }), ticket("T-2", { reviews: 3, minutes: [0, 10] }), ticket("T-3", { reviews: 3, minutes: [0] }),
  ticket("T-4", { reviews: 1, minutes: [] }), ticket("T-5", { reviews: 1, minutes: [] }), ticket("T-6", { reviews: 1, minutes: [0] }),
];

const sent = (key: string, more: Partial<SendBack> = {}): SendBack => ({ at, url: `pull/${key}`, head: "h", kind: "code", ...more });

const SEND_BACKS = [
  ...["T-1", "T-2", "T-3"].map((key) => sent(key, { reason: "acceptance" })),
  sent("T-1", { reason: "acceptance" }),
  ...["T-1", "T-2", "T-3", "T-4"].map((key) => sent(key, { reason: "untested" })),
  sent("T-5", { reason: "contract" }), sent("T-6", { reason: "contract" }),
  sent("T-4", { reason: "contract", kind: "held" }), sent("T-4", { reason: "contract", at: SINCE - 1 }), sent("T-4", { reason: "contract", at: UNTIL }),
  ...["T-1", "T-2", "T-3"].map((key) => sent(key, { reason: "other" })),
  sent("T-5"), sent("T-99", { reason: "untested" }),
];

const INPUT: RankInput = {
  sendBacks: SEND_BACKS, tickets: TICKETS, ticketByPull: new Map(TICKETS.map((each) => [`pull/${each.ticket}`, each.ticket])),
  lessons: [{ repository: "o/app", id: "L1", text: "Run the check.", since: at, confirmedAt: at, runs: [`T-1@${at}`, `T-1@${at + 1}`, `T-2@${at}`, `T-3@${SINCE - 1}`] }],
  personSince: SINCE, since: SINCE, until: UNTIL,
};

test("problems in three tickets or more are ranked by tickets times extra human minutes", () => {
  const ranking = rankingOf(INPUT);
  assert.equal(ranking.measure, "minutes");
  assert.deepEqual(ranking.ranked.map(({ fingerprint, tickets, score, deltas }) => [fingerprint, tickets.length, score, deltas]), [
    ["send-back:acceptance", 3, 36, { minutes: 12, rounds: 2, dollars: 4 }],
    ["send-back:untested", 4, 24, { minutes: 6, rounds: 2, dollars: 4 }],
  ]);
});

const cause = (id: string, tickets: string[]) => ({ fingerprint: `cause:${id}`, label: "is it one cause?", tickets });

test("HEY-656: a shared reason is a problem of its tickets, ranked from three and shown below", () => {
  const { ranked, notRanked } = rankingOf({ ...INPUT, causes: [cause("P-1:timing", ["T-1", "T-2", "T-3"]), cause("P-2:timing", ["T-1"])] });
  assert.deepEqual(ranked.find(({ fingerprint }) => fingerprint === "cause:P-1:timing")?.score, 36);
  assert.deepEqual(notRanked.find(({ fingerprint }) => fingerprint === "cause:P-2:timing")?.why, "in fewer than 3 tickets");
});

test("two problems that share tickets are both listed, with the number shared", () => {
  assert.deepEqual(rankingOf(INPUT).ranked[0].shares, [{ fingerprint: "send-back:untested", tickets: 3 }]);
});

test("a problem in fewer than three tickets, `other`, and a send-back with no reason are shown and not ranked", () => {
  const { notRanked, unattributed } = rankingOf(INPUT);
  assert.deepEqual(notRanked.map(({ fingerprint, tickets, why }) => [fingerprint, tickets, why]), [
    ["lesson:o/app:L1", 2, "in fewer than 3 tickets"],
    ["send-back:contract", 2, "in fewer than 3 tickets"],
    ["send-back:no-reason", 1, "the review gave no reason"],
    ["send-back:other", 3, "the reviewer's reason names no cause"],
  ]);
  assert.equal(unattributed, 1);
});

test("unknown human minutes for any ranked problem move the whole list to review rounds", () => {
  const tickets = TICKETS.map((each) => (["T-5", "T-6"].includes(each.ticket) ? { ...each, firstAt: SINCE - 1 } : each));
  const ranking = rankingOf({ ...INPUT, tickets: tickets.map((each) => (each.ticket === "T-4" ? { ...each, firstAt: SINCE - 1 } : each)) });
  assert.equal(ranking.measure, "rounds");
  assert.deepEqual(ranking.ranked.map(({ fingerprint, score, deltas }) => [fingerprint, score, deltas.minutes]), [
    ["send-back:untested", 8, null],
    ["send-back:acceptance", 6, null],
  ]);
});

test("with no record of what people did, no minutes are known", () => {
  assert.equal(rankingOf({ ...INPUT, personSince: undefined }).measure, "rounds");
});

test("a ticket that began before what the record keeps has unknown minutes, although it began after the record of people", () => {
  const day = 86_400_000;
  const tickets = TICKETS.map((each) => ({ ...each, firstAt: UNTIL - 36 * day }));
  const ranking = rankingOf({ ...INPUT, tickets, personSince: UNTIL - 40 * day });
  assert.deepEqual(ranking.ranked.map(({ deltas }) => deltas.minutes), [null, null]);
});

test("cost compares the priced spend, and says so when some spend could not be priced", () => {
  assert.equal(rankingOf(INPUT).ranked[0].deltas.pricedOnly, undefined);
  const unpriced = { at, dollars: 0, isFloor: true, isPriced: false };
  const tickets = TICKETS.map((each) => (each.ticket === "T-1" ? { ...each, spends: [...each.spends, unpriced] } : each));
  const { deltas } = rankingOf({ ...INPUT, tickets }).ranked[0];
  assert.deepEqual([deltas.dollars, deltas.pricedOnly], [4, true]);
  const none = TICKETS.map((each) => ({ ...each, spends: [unpriced] }));
  assert.equal(rankingOf({ ...INPUT, tickets: none }).ranked[0].deltas.dollars, null);
});

test("a lesson that cites as many runs as it keeps may have had more tickets", () => {
  const runs = Array.from({ length: 10 }, (_, index) => `T-${(index % 3) + 1}@${at + index}`);
  const lesson = { ...INPUT.lessons[0], runs };
  const of = (lessons: RankInput["lessons"]) => rankingOf({ ...INPUT, lessons }).ranked.find(({ fingerprint }) => fingerprint === "lesson:o/app:L1");
  assert.equal(of([lesson])?.atLeast, true);
  assert.equal(of([{ ...lesson, runs: runs.slice(1) }])?.atLeast, undefined);
});

test("a lesson with no run in the window is not listed, and problems with no ticket in common share none", () => {
  const old = { ...INPUT.lessons[0], id: "L2", runs: [`T-1@${SINCE - 1}`] };
  assert.ok(rankingOf({ ...INPUT, lessons: [old] }).notRanked.every(({ fingerprint }) => fingerprint !== "lesson:o/app:L2"));
  const sendBacks = [...["T-1", "T-2", "T-3"].map((key) => sent(key, { reason: "acceptance" })), ...["T-4", "T-5", "T-6"].map((key) => sent(key, { reason: "contract" }))];
  assert.deepEqual(rankingOf({ ...INPUT, sendBacks, lessons: [] }).ranked.map(({ shares }) => shares), [[], []]);
});

test("an impact of zero or less scores 0", () => {
  const sendBacks = ["T-4", "T-5", "T-6"].map((key) => sent(key, { reason: "contract" }));
  assert.deepEqual(rankingOf({ ...INPUT, sendBacks }).ranked.map(({ score, deltas }) => [score, deltas.minutes]), [[0, -12]]);
});
