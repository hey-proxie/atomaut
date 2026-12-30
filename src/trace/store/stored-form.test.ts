/**
 * A store on disk holds `null` AND a field left out, written by every version so far. Each must load to the meaning it has, and be written back as it was.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { render } from "../reports/trace-row-report.ts";
import { heldTotalsOf } from "../reports/trace-row-report/held-totals.ts";
import { appendEvents, outcomeSplit, readStore } from "../store.ts";
import { keyableCalls, waitingWakeIds } from "./index-queries.ts";
import type { Append } from "./stored-form.test.types.ts";
import { eventOfStoredText, storedLineOf } from "./stored-form.ts";
import { openTraceIndex } from "./trace-index.ts";

const made: string[] = [];
after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }); });

const storeOf = (...lines: object[]) => {
  const directory = mkdtempSync(join(tmpdir(), "stored-form-"));
  made.push(directory);
  const path = join(directory, "events.ndjson");
  writeFileSync(path, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  return path;
};

const base = (id: string, kind: string) => ({ id, kind, source: "transcript", at: Date.parse("2026-10-04T10:00:00Z"), session: "worker-9001", row: 9001, pr: null, repo: null, cause: null, causeKey: null, wakeId: null });

/** Each field a line may hold as `null`, with what that is in memory. */
const FIELDS = { actor: undefined, state: undefined, headSha: undefined, completedAt: undefined, runId: undefined, cost: undefined, costUsd: undefined, wallClockMs: undefined,
  deliveryLagMs: undefined, querySource: undefined, draft: undefined, servedBy: undefined, outcome: "untold", keyedBy: "none", toolCall: "none", toolMs: "none", toolRead: "none" };

const lineOf = (extra: object) => JSON.stringify({ ...base("e", "turn"), ...extra, last: 1 });
const loaded = (line: string): Record<string, unknown> => eventOfStoredText(line);

function assertBothFormsKept([field, meaning]: [string, string | undefined]): void {
  const empty = lineOf({ [field]: null });
  const absent = lineOf({});
  assert.equal(loaded(empty)[field], meaning, field);
  assert.deepEqual(Object.keys(loaded(absent)), Object.keys(JSON.parse(absent)), `${field} left out`);
  assert.equal(storedLineOf(eventOfStoredText(empty)), empty, `${field} written back`);
  assert.equal(storedLineOf(eventOfStoredText(absent)), absent, `${field} left out, written back`);
}

test("a line's `null` loads to its meaning, a field left out stays left out, and both are written back as they were", () => {
  for (const entry of Object.entries(FIELDS)) assertBothFormsKept(entry);
});

const OLD_LINES = [
  { ...base("turn:old", "turn"), costUsd: null, toolMs: null, toolCall: null, toolRead: null, wallClockMs: null },
  { ...base("turn:older", "turn") },
  { ...base("wake:asked", "wake"), source: "wake-ledger", outcome: null },
  { ...base("wake:open", "wake"), source: "wake-ledger" },
  { ...base("gh-call:1", "gh_call"), source: "gh-ledger", cost: null, keyedBy: null },
];

function assertNothingRewritten(append: Append): void {
  const path = storeOf(...OLD_LINES);
  const before = readFileSync(path, "utf8");
  assert.deepEqual(append(path), { added: 0, superseded: 0, skipped: OLD_LINES.length });
  assert.equal(readFileSync(path, "utf8"), before);
}

test("adding what an old store already holds rewrites none of its lines, with or without the index", () => {
  assertNothingRewritten((path) => appendEvents(path, readStore(path)));
  assertNothingRewritten((path) => {
    using index = openTraceIndex(path);
    return index.upsert(readStore(path));
  });
});

test("a corrected copy of an old wake is written in the old form", () => {
  const path = storeOf(OLD_LINES[2]);
  const [wake] = readStore(path);
  appendEvents(path, [{ ...wake, outcome: "untold", deliveryLagMs: 5 }]);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8").trim()), { ...OLD_LINES[2], deliveryLagMs: 5 });
});

test("the index waits on an old line's `keyedBy: null` and `outcome: null`, and on a wake with no outcome", () => {
  const path = storeOf(...OLD_LINES);
  using index = openTraceIndex(path);
  assert.deepEqual(waitingWakeIds(index), ["wake:asked", "wake:open"]);
  assert.deepEqual(keyableCalls(index).map((call) => [call.id, call.keyedBy]), [["gh-call:1", "none"]]);
});

test("an outcome asked and not told counts as null, and only one left out as not settled", () => {
  const events = readStore(storeOf(OLD_LINES[2], OLD_LINES[3]));
  const { total } = outcomeSplit({ events, window: { from: 0, to: Number.MAX_SAFE_INTEGER } });
  assert.deepEqual([total.wakes, total.null, total.unsettled], [2, 2, 1]);
});

test("the row report prints a GitHub record with no login as `by null`, as it did", () => {
  const events = readStore(storeOf({ ...base("gh:o/r#9001:filed:once", "filed"), source: "github", session: "github", actor: null }));
  assert.match(render({ number: 9001, rows: [9001], prs: [], events, held: heldTotalsOf(events) }), /FILED {3}row #9001 by null/);
});
