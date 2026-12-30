import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import { heldTotalsOf } from "../reports/trace-row-report/held-totals.ts";
import { costOf, PRICES, tokensOf, touchesOf, type TraceEvent } from "../store.ts";
import { repriceEvents } from "../store/spend/reprice.ts";
import { storedFormOf } from "../store/stored-form.ts";
import { subjectOf, subjectsOf } from "../store/subjects/cause-key.ts";
import { eventsForRow } from "../store/subjects/events-for-row.ts";
import { render, waterfallsOf } from "../trace.ts";
import { at, readPm, ROW_REPO, usage } from "../trace-fixture.ts";
import type { EventSubject, OutputPriceAct, OutputRow, StoredTurnOptions } from "./trace-cost.types.ts";

test("COST: the price table reproduces Claude Code's own cost_usd on the Haiku request it was checked against; Sonnet 5.5 is the page's rate, not the client's", () => {
  const haikuTokens = tokensOf(usage({ input: 10, output: 43, read: 12_548, write1h: 9289 }));
  assert.equal(costOf("claude-haiku-4-5-20251001", haikuTokens), 0.0200578);
  const request = tokensOf(usage({ input: 2, output: 4, read: 8650, write1h: 12_311 }));
  assert.equal(costOf("claude-sonnet-5-5", request), 0.050153);
  assert.equal(costOf("claude-sonnet-5-5", tokensOf({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 0 })), 0.1);
  assert.notEqual(costOf("claude-sonnet-5-5", request), 0.051018, "the old figure is no longer reproduced: that is the point");
  assert.equal(PRICES.find((price) => price.prefix === "claude-sonnet-5-5")?.verified, false);
  assert.deepEqual(PRICES.filter((price) => price.verified).map((price) => price.prefix), ["claude-haiku-4-5"], "exactly one row is marked verified: Haiku 4.5, whose cost_usd agrees with the page");
});

test("COST (#4186): a Haiku 5.5 turn is priced, not null, and Haiku 4.5 is unchanged", () => {
  const run = tokensOf({ input_tokens: 2, output_tokens: 4324, cache_read_input_tokens: 535, cache_creation_input_tokens: 8345 });
  assert.equal(run.cacheWrite1h, 8345, "CONTROL: the write is read as the 1-hour kind, the rate every transcript uses");
  const haiku55 = costOf("claude-haiku-5-5", run);
  assert.equal(typeof haiku55, "number", "priced, never null");
  assert.equal(haiku55, 0.00383655, "2 x 0.1 + 4324 x 0.5 + 535 x 0.01 + 8345 x 0.2, over 1e6");
  assert.equal(Math.round(haiku55 * 1e5) / 1e5, 0.00384, "agrees with the CLI's figure to its printed precision");
  assert.equal(costOf("claude-haiku-5-5-20260601", run), haiku55, "a dated suffix still matches");
  assert.equal(costOf("claude-haiku-4-5", run), 0.0383655, "Haiku 4.5 is not priced as 5.5: 2 x 1 + 4324 x 5 + 535 x 0.1 + 8345 x 2, over 1e6");
  const haikuTokens = tokensOf(usage({ input: 10, output: 43, read: 12_548, write1h: 9289 }));
  assert.equal(costOf("claude-haiku-4-5-20251001", haikuTokens), 0.0200578, "Haiku 4.5 is unchanged");
  const long = tokensOf({ input_tokens: 100_001, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
  assert.equal(costOf("claude-haiku-5-5", long), null, "a prompt above 100K is on the page's other card: unknown, never the short-prompt rate");
});

test("COST (#3582): claude-sonnet-5 and claude-opus-5 are priced at their own rates, and the 5.5 ids still at theirs", () => {
  const tokens = tokensOf({ input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 0 });
  assert.equal(costOf("claude-sonnet-5", tokens), 2 + 10 + 0.2, "Sonnet 5 stays at $0.20: only Sonnet 5.5 moved (#4057)");
  assert.equal(costOf("claude-opus-5", tokens), 5 + 25 + 0.5);
  assert.equal(costOf("claude-opus-5-5", tokens), 4 + 20 + 0.2, "5.5 is not priced as 5: the shorter prefix must stand after the longer");
  assert.equal(costOf("claude-sonnet-5-5", tokens), 2 + 10 + 0.1, "5.5 is not priced as 5: Sonnet 5.5 reads at $0.10 and Sonnet 5 at $0.20");
  assert.equal(costOf("gpt-5.6-terra", tokens), null, "a Codex model with no sourced row: unknown, never 0 (gpt-5.6-luna has one since #4076)");
  assert.equal(costOf("claude-opus-4-8", tokens), null, "a model still without a row stays null");
});

test("COST (#4057): Fable 5.1 reads at $0.25 and Fable 5 at $1 (the page lists them apart), the longer prefix standing first", () => {
  const read = tokensOf({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 0 });
  assert.equal(costOf("claude-fable-5-1", read), 0.25);
  assert.equal(costOf("claude-fable-5", read), 1);
  const prefixes = PRICES.map((price) => price.prefix);
  assert.ok(prefixes.includes("claude-fable-5-1") && prefixes.indexOf("claude-fable-5-1") < prefixes.indexOf("claude-fable-5"), "5.1 stands before 5");
  const without = PRICES.filter((price) => price.prefix !== "claude-fable-5-1");
  assert.equal(without.length, PRICES.length - 1, "the table holds exactly one row to delete");
  assert.equal(present(fable51RowOf(PRICES), "the 5.1 row").cacheRead, 0.25);
  assert.equal(present(fable51RowOf(without), "a row for a 5.1 turn").cacheRead, 1, "without its own row a 5.1 turn is priced as Fable 5");
});

test("COST (#3582): POSITIVE CONTROL: with the two rows deleted the same turns are unpriced", () => {
  const tokens = tokensOf(usage({ input: 10, output: 20, read: 30, write1h: 40 }));
  const without = PRICES.filter((price) => price.prefix !== "claude-opus-5" && price.prefix !== "claude-sonnet-5");
  assert.equal(without.length, PRICES.length - 2, "the table holds exactly those two rows to delete");
  assert.equal(priceRowOf(without, "claude-opus-5"), null);
  assert.equal(priceRowOf(without, "claude-sonnet-5"), null);
  assert.ok(priceRowOf(PRICES, "claude-opus-5") && priceRowOf(PRICES, "claude-sonnet-5") && costOf("claude-opus-5", tokens) !== null);
});

test("COST: a model with no price is null, never 0; and a missing split is priced as 1-hour writes", () => {
  const idle = tokensOf(usage({ input: 1, output: 5, read: 0, write1h: 0 }));
  assert.equal(costOf("<synthetic>", idle), null);
  assert.equal(costOf(undefined, idle), null);
  const unsplit = tokensOf({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 1000 });
  assert.deepEqual([unsplit.cacheWrite5m, unsplit.cacheWrite1h], [0, 1000]);
});

const turnsAbout = (events: TraceEvent[], subject: EventSubject) => eventsForRow(events, subject).filter((event) => event.kind === "turn").map((event) => event.id);

test("PRODUCT-MANAGER: a key that names several rows puts the wake and its turns on EACH of them, and keeps row null", () => {
  assert.deepEqual(subjectsOf("product-manager/row-call-count-signal/9001,9002"), { rows: [9001, 9002] });
  assert.deepEqual(subjectsOf("orchestrator/pr-green-unarmed/9100,9101"), { prs: [9100, 9101] }, "a pull-request cause lists pull requests");
  for (const single of ["product-manager/row-call-count-signal/9001", "orchestrator/ready-row-unclaimed/9050", "ceo/org-health/order-deferred-too-long", "product-manager/answer-owed/row-9001"]) {
    assert.deepEqual(subjectsOf(single), {}, `${single} names one subject or none`);
  }
  assert.equal(subjectOf("product-manager/row-call-count-signal/9001,9002").row, null, "subjectOf still does not guess");
  const { events } = readPm();
  const wake = events.find((event) => event.kind === "wake");
  assert.deepEqual([wake?.row, wake?.rows], [null, [9001, 9002]]);
  assert.deepEqual(turnsAbout(events, { rows: [9001], prs: [] }), ["turn:pm_1", "turn:pm_2"], "the turns of the wake are on row 9001, which they were not before");
  assert.deepEqual(turnsAbout(events, { rows: [9002], prs: [] }).slice(0, 2), ["turn:pm_1", "turn:pm_2"]);
  assert.equal(eventsForRow(events, { rows: [9001], prs: [] }).some((event) => event.kind === "wake"), true, "so is the wake itself");
});

test("PRODUCT-MANAGER: a turn that WROTE to a row is on that row, whatever its wake named; a read, another repository's number and a `gh api` write are not", () => {
  const { events } = readPm();
  assert.deepEqual(turnsAbout(events, { rows: [9004], prs: [] }), ["turn:pm_3"], "the edit of 9004 is on 9004 though the order was about 9003");
  assert.deepEqual(turnsAbout(events, { rows: [9003], prs: [] }), ["turn:pm_3"], "and the edit of 9003 is on 9003");
  assert.deepEqual(turnsAbout(events, { rows: [9005], prs: [] }), [], "a `gh issue view` is not what ruled on a row");
  assert.deepEqual(turnsAbout(events, { rows: [9006], prs: [] }), [], "`--repo a11ign/elsewhere` is another repository's 9006");
  assert.deepEqual(turnsAbout(events, { rows: [9008], prs: [] }), [], "a `gh api` write is not read");
  assert.deepEqual(turnsAbout(events, { rows: [9007], prs: [] }), ["turn:pm_7"], "positive control: `-R` naming the primary repository is the primary's 9007");
  assert.deepEqual(turnsAbout(events, { rows: [], prs: [9100] }), ["turn:pm_6"], "a pull request: the review in the primary checkout counts, the comment run from an atomaut clone does not");
  const pm3 = events.find((event) => event.id === "turn:pm_3");
  assert.ok(pm3);
  assert.deepEqual([pm3.row, pm3.touchedRows], [null, [9003, 9004]]);
  assert.deepEqual(touchesOf([], ROW_REPO), {}, "a turn that wrote to nothing carries no field");
});

const storedTurn = ({ id, model, costUsd, extra = {} }: StoredTurnOptions): TraceEvent => ({ id, kind: "turn", source: "transcript", at: at("2026-10-04T11:00:00Z"), session: "reviewer-9100", row: null, pr: 9100, repo: null, cause: null, causeKey: null,
  wakeId: null, model, tokens: { input: 1000, output: 500, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, costUsd: costUsd ?? undefined, ...extra });

test("REPRICED: repriceEvents prices from PRICES now, never from the line, and leaves a model with no price null and every other event alone", () => {
  const late = storedTurn({ id: "turn:late", model: "claude-sonnet-5", costUsd: null });
  const wrong = storedTurn({ id: "turn:wrong", model: "claude-sonnet-5", costUsd: 99 });
  const codex = storedTurn({ id: "codex-turn:r1", model: "gpt-5.6-terra", costUsd: null, extra: { harness: "codex" } });
  const synthetic = storedTurn({ id: "turn:syn", model: "<synthetic>", costUsd: null });
  const wake: TraceEvent = { id: "wake:1", kind: "wake", source: "wake-ledger", at: 1, session: "x", row: null, pr: null, repo: null, cause: null, causeKey: null, wakeId: "wake:1" };
  const [repricedLate, repricedWrong, repricedCodex, repricedSynthetic, repricedWake] = repriceEvents([late, wrong, codex, synthetic, wake]);
  assert.equal(repricedLate.costUsd, (1000 * 2 + 500 * 10) / 1e6, "priced since: the Sonnet 5 row did not exist when this line was written");
  assert.equal(repricedWrong.costUsd, repricedLate.costUsd, "the stored 99 is not trusted over PRICES");
  assert.equal(storedFormOf(repricedCodex).costUsd, null, "no Codex rate is sourced: null, never 0");
  assert.equal(storedFormOf(repricedSynthetic).costUsd, null);
  assert.equal(repricedWake, wake, "not a turn: returned as it came");
  assert.equal(late.costUsd, undefined, "the input is not mutated: the store stays as it was written");
  const same = storedTurn({ id: "turn:same", model: "claude-sonnet-5", costUsd: repricedLate.costUsd });
  assert.equal(repriceEvents([same])[0], same, "a turn already at PRICES is the same object");
});

test("REPRICED: a changed price in PRICES moves a turn stored at the old one", () => {
  const row = PRICES.find((price) => price.prefix === "claude-opus-5");
  assert.ok(row);
  const stored = storedTurn({ id: "turn:opus", model: "claude-opus-5", costUsd: costOf("claude-opus-5", { input: 1000, output: 500, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }) });
  atOutputPrice(row, row.output * 2, () => assert.equal(repriceEvents([stored])[0].costUsd, (1000 * 5 + 500 * 50) / 1e6));
  assert.equal(repriceEvents([stored])[0].costUsd, stored.costUsd);
});

/**
 * The first price row a model's name starts with, or null when none does.
 * @param table the price table
 * @param model the model's name
 */
const priceRowOf = (table: typeof PRICES, model: string) => table.find((entry) => model.startsWith(String(entry.prefix))) ?? null;

/**
 * The first price row the 5.1 model's name starts with.
 * @param table the price table
 */
const fable51RowOf = (table: typeof PRICES) => table.find((entry) => "claude-fable-5-1".startsWith(String(entry.prefix)));

function atOutputPrice(row: OutputRow, price: number, act: OutputPriceAct) {
  const was = row.output;
  try {
    Object.assign(row, { output: price });
    act();
  } finally {
    Object.assign(row, { output: was });
  }
}

const REPRICED_REPORT = [
  { name: "the line shows dollars", pattern: /turn\s+\?\s+\$0\.0070\s.*claude-sonnet-5\n/, message: "the line shows dollars" },
  { name: "the Codex line stays unpriced", pattern: /turn\s+\?\s+\$\?\s.*gpt-5\.6-terra\n/, message: "the Codex line stays unpriced" },
  { name: "the actor's total is priced", pattern: /\n {2}reviewer-9100\s+1 turns\s+\$0\.0070 over 1 priced\s+out 500\n/, message: undefined },
  { name: "the Codex actor is unpriced", pattern: /\n {2}reviewer-9100 \(codex\)\s+1 turns\s+\$0\.0000 over 0 priced\s+out 500\n/, message: undefined },
];

testEach("REPRICED: the report prints a turn stored null at its price (per line and per actor), and the Codex turn beside it is still $? and unpriced", REPRICED_REPORT, (testCase) => {
  const events = [storedTurn({ id: "turn:late", model: "claude-sonnet-5", costUsd: null }), storedTurn({ id: "codex-turn:r1", model: "gpt-5.6-terra", costUsd: null, extra: { harness: "codex", at: at("2026-10-04T11:05:00Z") } })];
  const text = render({ number: 9100, rows: [], prs: [9100], events, held: heldTotalsOf(events) });
  assert.match(text, testCase.pattern, testCase.message);
});

test("REPRICED: the waterfall's dollars are at PRICES too (a turn stored null of a model priced since is in them, a Codex turn is counted unpriced)", () => {
  const events = [storedTurn({ id: "turn:late", model: "claude-sonnet-5", costUsd: null }), storedTurn({ id: "codex-turn:r1", model: "gpt-5.6-terra", costUsd: null, extra: { harness: "codex" } })];
  const [{ waterfall: drawn }] = waterfallsOf({ rows: [], prs: [9100], number: 9100, events, now: at("2026-10-05T00:00:00Z") });
  assert.equal(drawn.spend.dollars, (1000 * 2 + 500 * 10) / 1e6);
  assert.deepEqual([drawn.spend.priced, drawn.spend.unpriced], [1, 1]);
});
