/** module: HEY-491 -- the `person-check` items of `needs_attention` */
import assert from "node:assert/strict";
import { test } from "node:test";
import { attentionItems } from "../needs-attention.ts";
import { personCheckItems } from "./person-checks.ts";
import { sortItems } from "../../ticket-mode/operator/items.ts";
import { EMPTY_LEDGER } from "../../ticket-mode/operator/ledger.ts";
import type { AfterMergeCheck } from "../../ticket-mode/queue-view/board-view.types.ts";

const row = (over: Partial<AfterMergeCheck> = {}): AfterMergeCheck => ({
  id: "A11-7#1", key: "A11-7", url: null, line: "The owner picks the licence.", runner: "person", listedAt: 500, state: "open", owner: "The owner", followUpText: null, needsYou: "legal or licensing", overdue: false, ...over,
});
const ITEM = { kind: "person-check", key: "A11-7", since: 500, reason: "A11-7#1 waits on a person (legal or licensing): The owner picks the licence.",
  act: "record_check(id: \"A11-7#1\", result: \"passed\" or \"failed\", evidence: \"<what you saw>\", confirm: true) once you have run it; or result: \"later\" with until: \"<YYYY-MM-DD>\" and why it waits" };

test("HEY-491: a check that waits on a person is an item naming record_check; a failed row that waits for its follow-up is none", () => {
  assert.deepEqual(personCheckItems({ afterMergeChecks: [row(), row({ id: "A11-8#1", state: "failed", needsYou: null })] }), [ITEM]);
  assert.deepEqual(personCheckItems({}), [], "a board older than the list serves none");
});

test("HEY-491: needs_attention lists a person's check in the needs-you lane, and it explains no stall of its ticket", () => {
  const stalled = { kind: "stalled" as const, key: "A11-7", target: "A11-7", reason: "quiet", since: 100, act: "retry" };
  const items = attentionItems({ asks: [], queue: { entries: [], max: 1, afterMergeChecks: [row()] }, health: null, signals: [stalled] }, 1_000);
  assert.deepEqual(items.map(({ kind, lane }) => [kind, lane]), [["person-check", "needs-you"], ["stalled", "watching"]]);
});

test("HEY-493: a parked check is one watching item that explains no stall, and the operator run neither offers nor routes it", async () => {
  const parked = row({ needsYou: null, parked: { until: "2027-01-15", why: "held" } });
  const stalled = { kind: "stalled" as const, key: "A11-7", target: "A11-7", reason: "quiet", since: 100, act: "retry" };
  const items = attentionItems({ asks: [], queue: { entries: [], max: 1, afterMergeChecks: [parked] }, health: null, signals: [stalled] }, 1_000);
  assert.deepEqual(items.map(({ kind }) => kind).toSorted((a, b) => a.localeCompare(b)), ["person-check-parked", "stalled"]);
  const sorted = await sortItems(items.filter(({ kind }) => kind === "person-check-parked"), { ledger: EMPTY_LEDGER, now: 1_000, redPullsOf: () => [], isBotPull: async () => false });
  assert.deepEqual(sorted, { offered: [], routed: [] });
  assert.deepEqual(personCheckItems({ afterMergeChecks: [parked] }).map(({ since, act }) => [since, act]), [[500, "none until then; record_check(id: \"A11-7#1\", ...) records its result sooner or changes the date"]]);
});
