// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board's list view, in memory
/** HEY-172: the not-starting card says which ticket the host cannot take and how many GB it was asked for */
import assert from "node:assert/strict";
import { test } from "node:test";
import { attentionItems } from "../../needs-attention.ts";
import type { ViewEntry } from "../../../ticket-mode/board-view/view-types-and-filters.ts";

const NOW = Date.parse("2026-12-17T13:41:00Z");
const MINUTE = 60_000;
const HOLDING = "1 queued that the host cannot take now: A11-673 (needs 20.0 GB)";

test("HEY-172: a queue held 66 minutes for fit, with free slots, is one not-starting item that names the ticket and the GB asked", () => {
  const queued = { ticket: { key: "A11-673" }, phase: "queued" } as unknown as ViewEntry;
  const figures = { runs: { holding: HOLDING, holdingForMs: 66 * MINUTE, sinceLastStartMs: 66 * MINUTE, freeSlots: 9, startable: 1 }, fill: { lastEarlyReturn: null } };
  const items = attentionItems({ asks: [], queue: { entries: [queued], max: 10 }, health: { figures } as never }, NOW).filter(({ kind }) => kind === "not-starting");
  assert.equal(items.length, 1);
  const text = `${items[0]!.reason} ${items[0]!.act ?? ""}`;
  assert.match(text, /A11-673/);
  assert.match(text, /needs 20\.0 GB/);
});
