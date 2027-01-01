/** HEY-642: the words of `atomaut improve rank`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { RankedProblem, Ranking } from "./rank.types.ts";
import { rankText } from "./text.ts";

const ranking = (count: number, deltas: RankedProblem["deltas"]): Ranking => ({
  since: 0, until: 86_400_000, measure: "minutes", notRanked: [], unattributed: 2,
  ranked: [{ fingerprint: "send-back:untested", label: "sent back: untested", tickets: Array.from({ length: count }, (_, index) => `T-${index + 1}`), score: 1.234, deltas, shares: [] }],
});

test("a problem names ten of its tickets and says how many more there are", () => {
  const deltas = { minutes: 1, rounds: 0, dollars: 0 };
  assert.match(rankText(ranking(10, deltas), [], []), /10 tickets: T-1, .*, T-10\n/);
  assert.match(rankText(ranking(12, deltas), [], []), /12 tickets: T-1, .*, T-10 and 2 more\n/);
});

test("a count that may be short reads as a floor", () => {
  const short = ranking(3, { minutes: 1, rounds: 0, dollars: 0 });
  assert.match(rankText({ ...short, ranked: [{ ...short.ranked[0], atLeast: true }] }, [], []), /at least 3 tickets/);
});

test("a cost that compares only the priced spend says so", () => {
  assert.match(rankText(ranking(3, { minutes: 1, rounds: 0, dollars: 2, pricedOnly: true }), [], []), /cost \+\$2 \(priced spend only\)/);
});

test("a difference of nothing reads +0, not as a gain", () => {
  assert.match(rankText(ranking(3, { minutes: 0, rounds: 0, dollars: 0 }), [], []), /human minutes \+0, review rounds \+0, cost \+\$0/);
});

test("a gain reads with a minus sign, an unknown figure as unknown, and what was not read is said", () => {
  const text = rankText(ranking(3, { minutes: -2.5, rounds: null, dollars: -1.005 }), [], ["send-backs: not read (x)"]);
  assert.match(text, /score 1\.23, /);
  assert.match(text, /human minutes -2\.5, review rounds unknown, cost -\$1/);
  assert.match(text, /2 send-backs are of pull requests no ticket on record opened\./);
  assert.match(text, /causes\.\nsend-backs: not read \(x\)\n/);
});
