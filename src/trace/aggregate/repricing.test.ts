// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every source is an injected fixture; `aggregate` is a pure function and calls no `gh`
import assert from "node:assert/strict";
import { test } from "node:test";
import { aggregate, renderAggregate } from "../aggregate.ts";
import { PRICES, type TraceEvent } from "../store.ts";
import { ROW_REPO, WEEK_A, NOW, HELD_FROM, assertNear, turn, pull, weekOf, present, type TurnFields } from "./aggregate-fixture.ts";

/** A report prices a turn from `PRICES` as it stands and ignores the stored figure: an unchanged transcript is not read again, so a price added later reached none of the turns stored before it.
 * @param fields the turn's fields, as the store holds them
 * @param fields.when the time the turn was stored at
 * @param fields.model the model the turn ran on
 * @param fields.costUsd the dollars stored with the turn, or null
 * @param fields.extra the other fields of the turn
 */
const storedAt = ({ when, model, costUsd, extra = {} }: { when: string; model: string; costUsd: number | null; extra?: Partial<TurnFields>; }) => turn({ when, session: "worker-9", row: 9, cost: costUsd, model, tokens: [1000, 500, 0, 0], ...extra });
const oneRow = (events: TraceEvent[]) => aggregate({
  events, pulls: [pull({ number: 1, row: 9, openedIso: "2026-09-21T10:00:00Z", mergedIso: "2026-09-23T10:00:00Z" })], rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "t" },
});

test("REPRICED: a stored turn of a model priced SINCE (claude-sonnet-5, stored null) prints priced, its dollars from PRICES and not from the line", () => {
  const week = weekOf(oneRow([storedAt({ when: "2026-09-22T10:00:00Z", model: "claude-sonnet-5", costUsd: null })]), WEEK_A);
  const row9 = week.rows[0];
  assertNear(row9.dollars, (1000 * 2 + 500 * 10) / 1e6);
  assert.deepEqual([row9.floor, row9.unpriced], [false, 0]);
  assert.deepEqual(week.spend.unpricedModels, []);
  assert.equal(week.perRow.noPrice, 0);
});

test("CODEX UNPRICED (#4057): the report prints the Codex turns it could not price as a line of their own, with their count and tokens, and not inside a total", () => {
  const codex = (when: string, tokens: number[]) => storedAt({ when: when, model: "gpt-5.6-terra", costUsd: null, extra: { harness: "codex", tokens } });
  const events = [storedAt({ when: "2026-09-22T10:00:00Z", model: "claude-sonnet-5", costUsd: null }), codex("2026-09-22T11:00:00Z", [10, 0, 990, 0]), codex("2026-09-22T12:00:00Z", [20, 5, 1475, 0])];
  const week = weekOf(oneRow(events), WEEK_A);
  assert.deepEqual(week.spend.unpricedCodex, { turns: 2, tokens: 2500 }, "1000 + 1500 tokens over the two Codex turns, the Claude turn's 1500 not among them");
  assert.match(renderAggregate(oneRow(events)), /CODEX turns not priced \(no rate sourced; in no dollar figure above\): 2 turns, 2,500 tokens/);
  const none = oneRow([storedAt({ when: "2026-09-22T10:00:00Z", model: "claude-sonnet-5", costUsd: null }), storedAt({ when: "2026-09-22T11:00:00Z", model: "<synthetic>", costUsd: null })]);
  assert.deepEqual(weekOf(none, WEEK_A).spend.unpricedCodex, { turns: 0, tokens: 0 });
  assert.match(renderAggregate(none), /CODEX turns not priced \(no rate sourced; in no dollar figure above\): 0 turns, 0 tokens/);
});

test("REPRICED: the stored figure is not trusted over PRICES (a line that says 99 for a turn PRICES puts at 0.007)", () => {
  const row9 = weekOf(oneRow([storedAt({ when: "2026-09-22T10:00:00Z", model: "claude-sonnet-5", costUsd: 99 })]), WEEK_A).rows[0];
  assertNear(row9.dollars, 0.007);
});

test("REPRICED, positive control: a Codex turn stored null stays UNPRICED (null, never 0) and its row stays a FLOOR of the Claude turn beside it", () => {
  const week = weekOf(oneRow([storedAt({ when: "2026-09-22T10:00:00Z", model: "claude-sonnet-5", costUsd: null }), storedAt({ when: "2026-09-22T11:00:00Z", model: "gpt-5.6-terra", costUsd: null })]), WEEK_A);
  const row9 = week.rows[0];
  assertNear(row9.dollars, 0.007);
  assert.deepEqual([row9.floor, row9.unpriced], [true, 1]);
  assert.deepEqual(week.spend.unpricedModels, [["gpt-5.6-terra", 1]]);
  const only = weekOf(oneRow([storedAt({ when: "2026-09-22T10:00:00Z", model: "gpt-5.6-terra", costUsd: null })]), WEEK_A);
  assert.equal(only.rows[0].dollars, null, "a row of only unpriced turns has no dollar figure");
});

test("REPRICED: a changed price in PRICES moves a turn that was stored at the old one", () => {
  const events = [storedAt({ when: "2026-09-22T10:00:00Z", model: "claude-sonnet-5", costUsd: 0.007 })];
  const row = present(PRICES.find((price) => price.prefix === "claude-sonnet-5"));
  const was = row.input;
  const dollarsOfRow = () => weekOf(oneRow(events), WEEK_A).rows[0].dollars;
  const dollarsAtDoubledInput = () => { row.input = was * 2; return dollarsOfRow(); };
  const assertAtStoredAndDoubledPrice = () => {
    try {
      assertNear(dollarsOfRow(), 0.007);
      assertNear(dollarsAtDoubledInput(), (1000 * 4 + 500 * 10) / 1e6);
    } finally {
      row.input = was;
    }
  };
  assertAtStoredAndDoubledPrice();
  assertNear(dollarsOfRow(), 0.007);
});
