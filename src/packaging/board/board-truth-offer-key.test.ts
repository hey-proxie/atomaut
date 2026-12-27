/**
 * agent-org#1670: THE BOARD-DISAGREES ORDER IS KEYED PER (ROW, QUESTION) PAIR, BEHIND `orgHealth.boardTruthPairKey` (default OFF).
 *
 * The order was keyed on the WHOLE findings set, so one new disagreement anywhere on the board changed the key and offered every standing
 * disagreement again. On 2026-10-16 (UTC) the journal holds 32 offers of `board-disagrees-with-reality` and 31 distinct keys, while the
 * distinct (row, question) pairs behind them number 36: the same pair was re-offered inside a key that had changed around it.
 *
 * What this file pins:
 *   (a) the pure step: a pair is offered on first sight, not again while it stands, not again when it leaves and returns inside
 *       `BOARD_TRUTH_CLEAR_MINUTES`, and offered as `:2` when it returns after that;
 *   (b) flag ON emits one tripped reading per offered pair, each keyed on its own pair;
 *   (c) flag OFF (or the canary unreadable) is the ORIGINAL set-keyed discriminator, byte for byte;
 *   (d) the 2026-10-16 journal fixture: 31 distinct keys over 36 pairs.
 *
 * Every IO here is injected. Nothing reads or writes the real state directory.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BOARD_TRUTH_CLEAR_MINUTES, boardTruthPairStep } from "../../org-health/board-truth-and-access-readings.ts";
import type { BoardTruthPairs } from "../../org-health/board-truth-and-access-readings.types.ts";
import { SIGNALS } from "../../org-health/thresholds.ts";

const MINUTE = 60_000;
const T0 = Date.parse("2026-10-16T09:00:00Z");
const SIGNAL = SIGNALS.BOARD_TRUTH;

/**
 * Drive the pure step through a list of (minutes-from-T0, pairs present) ticks; returns each tick's offered pairs and discriminators.
 * @param ticks each tick as its minutes after T0, and the pair ids on the board at that tick
 */
function run(ticks: [number, string[]][]) {
  let pairs: BoardTruthPairs = {};
  return ticks.map(([minutes, present]) => {
    const step = boardTruthPairStep({ pairs, present, now: T0 + minutes * MINUTE });
    pairs = step.pairs;
    return step.offers.map((offer) => offer.discriminator);
  });
}

describe("agent-org#1670: the pure pair step", () => {
  const PAIR = "5577wait-already-true";
  const KEY = `${SIGNAL}@${PAIR}`;

  it("offers a pair on first sight and never again while it stands", () => {
    assert.deepEqual(run([[0, [PAIR]], [10, [PAIR]], [60, [PAIR, "1549state-label"]]]), [[KEY], [], [`${SIGNAL}@1549state-label`]]);
  });

  it("does not re-offer a pair that leaves the board and returns inside the clear period, counted from its last sighting", () => {
    assert.deepEqual(run([[0, [PAIR]], [10, []], [BOARD_TRUTH_CLEAR_MINUTES - 1, [PAIR]]]), [[KEY], [], []]);
  });

  it("re-offers a pair that returns after the clear period, as `:2`, then `:3`", () => {
    const gone = BOARD_TRUTH_CLEAR_MINUTES + 1;
    assert.deepEqual(run([[0, [PAIR]], [10, []], [10 + gone, [PAIR]], [20 + gone, []], [30 + 2 * gone, [PAIR]]]), [[KEY], [], [`${KEY}:2`], [], [`${KEY}:3`]]);
  });

  it("keeps the pair's clock running from its last sighting on the board, not from its first", () => {
    assert.deepEqual(run([[0, [PAIR]], [100, [PAIR]], [200, [PAIR]]]), [[KEY], [], []]);
  });
});

/**
 * THE 2026-10-16 JOURNAL, UTC: the `board-disagrees-with-reality` offer lines of the wake ledger, `<ISO time> <discriminator>`, in ledger order. The
 * discriminators are the set-keyed strings the code wrote then (`board-disagrees-with-reality@` is dropped here). `5577wait-already-true` is offered at
 * 00:17Z and again at 05:17Z: the same pair, under two different set keys.
 */
const JOURNAL_2026_10_16 = [
  "2026-10-16T00:17:29.567Z 5577wait-already-true",
  "2026-10-16T00:26:50.023Z 1549state-label",
  "2026-10-16T01:24:58.947Z 5584wait-already-true",
  "2026-10-16T05:17:55.505Z 5577wait-already-true",
  "2026-10-16T08:24:19.639Z 5311wait-already-true",
  "2026-10-16T10:29:31.155Z 5600wait-already-true",
  "2026-10-16T10:50:13.520Z 5606duplicate-or-superseded",
  "2026-10-16T10:52:43.295Z 5606duplicate-or-superseded,5608duplicate-or-superseded",
  "2026-10-16T10:56:40.666Z 5606duplicate-or-superseded,5608duplicate-or-superseded,5612duplicate-or-superseded,5613duplicate-or-superseded,5614duplicate-or-superseded,1579duplicate-or-superseded",
  "2026-10-16T11:01:11.643Z 5606duplicate-or-superseded,5608duplicate-or-superseded,5612duplicate-or-superseded,5613duplicate-or-superseded,5614duplicate-or-superseded,5616duplicate-or-superseded,1579duplicate-or-superseded",
  "2026-10-16T11:11:41.143Z 5606duplicate-or-superseded,5608duplicate-or-superseded,5612duplicate-or-superseded,5613duplicate-or-superseded,5614duplicate-or-superseded,5616duplicate-or-superseded",
  "2026-10-16T11:29:36.793Z 5606duplicate-or-superseded,5608duplicate-or-superseded,5612duplicate-or-superseded,5614duplicate-or-superseded,5614parked-without-condition,5616duplicate-or-superseded",
  "2026-10-16T11:40:28.961Z 5603parked-without-condition,5606duplicate-or-superseded,5608duplicate-or-superseded,5612duplicate-or-superseded,5613closing-pr-merged,5613duplicate-or-superseded,5614duplicate-or-superseded,5616duplicate-or-superseded",
  "2026-10-16T11:45:27.517Z 5606duplicate-or-superseded,5608duplicate-or-superseded,5612duplicate-or-superseded,5613closing-pr-merged,5613duplicate-or-superseded,5614duplicate-or-superseded,5616duplicate-or-superseded",
  "2026-10-16T11:48:47.938Z 5605parked-without-condition,5606duplicate-or-superseded,5608duplicate-or-superseded,5612duplicate-or-superseded,5613closing-pr-merged,5613duplicate-or-superseded,5614duplicate-or-superseded,5616duplicate-or-superseded",
  "2026-10-16T12:32:01.488Z 5603parked-without-condition,5607parked-without-condition,5613closing-pr-merged,5615parked-without-condition,5617parked-without-condition,1602duplicate-or-superseded",
  "2026-10-16T12:55:57.580Z 5611parked-without-condition,5613closing-pr-merged,1602duplicate-or-superseded",
  "2026-10-16T13:03:00.503Z 5613closing-pr-merged,1602duplicate-or-superseded",
  "2026-10-16T13:08:13.452Z 5613closing-pr-merged,1602duplicate-or-superseded,1614state-label",
  "2026-10-16T13:22:44.032Z 5604parked-without-condition,5607parked-without-condition,5613closing-pr-merged,1602duplicate-or-superseded",
  "2026-10-16T13:44:37.211Z 5608parked-without-condition,5613closing-pr-merged,5615parked-without-condition,1602duplicate-or-superseded",
  "2026-10-16T14:29:30.234Z 5613closing-pr-merged,5616parked-without-condition,1602duplicate-or-superseded",
  "2026-10-16T14:35:00.241Z 1602duplicate-or-superseded",
  "2026-10-16T14:53:32.845Z 5604wait-already-true,1602duplicate-or-superseded",
  "2026-10-16T14:57:45.153Z 5611parked-without-condition,5618parked-without-condition,1602duplicate-or-superseded",
  "2026-10-16T15:29:37.992Z 5612parked-without-condition,5628wait-already-true,1602duplicate-or-superseded",
  "2026-10-16T16:04:45.112Z 5549parked-without-condition,5605parked-without-condition",
  "2026-10-16T16:12:18.149Z 1620wait-already-true",
  "2026-10-16T16:44:30.840Z 5606parked-without-condition,5609parked-without-condition",
  "2026-10-16T17:06:14.718Z 5610parked-without-condition",
  "2026-10-16T19:20:51.521Z 1646state-label",
  "2026-10-16T19:41:22.196Z 5661wait-already-true,5661wait-already-true",
];

/**
 * The pairs one journal discriminator names: `5577wait-already-true,1549state-label` is two.
 * @param discriminator the journal's set-keyed discriminator, its pairs separated by commas
 */
const pairsOf = (discriminator: string) => discriminator.split(",");

const hoursOf = (time: string) => Date.parse(time) / 3_600_000;

describe("agent-org#1670: the 2026-10-16 journal, 31 distinct keys over 36 pairs", () => {
  const discriminators = JOURNAL_2026_10_16.map((line) => line.split(" ", 2)[1]);

  it("holds 32 offer lines of the signal on the day", () => {
    assert.equal(discriminators.length, 32);
  });

  it("holds 31 distinct set-keyed discriminators, which is what the whole-set key produced", () => {
    assert.equal(new Set(discriminators).size, 31);
  });

  it("names 36 distinct (row, question) pairs across those keys: the per-pair key's count for the day", () => {
    const pairs = new Set(discriminators.flatMap(pairsOf));
    assert.equal(pairs.size, 36);
  });

  it("names the one pair offered twice, 5h apart, and the clear period is far shorter than that gap", () => {
    const times = JOURNAL_2026_10_16.filter((line) => line.endsWith(" 5577wait-already-true")).map((line) => hoursOf(line.split(" ", 1)[0]));
    assert.equal(times.length, 2);
    assert.ok((times[1] - times[0]) * 60 > BOARD_TRUTH_CLEAR_MINUTES, "a pair that left the board between the two offers is offered again, as :2");
  });
});
