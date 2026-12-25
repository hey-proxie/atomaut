// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every store is a file this test writes
/** HEY-403: the store through its index keeps one line per id, finds the duplicates `duplicateIds` finds, and finishes what a killed run left */
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { appendToStore, openStore, readStore, rewriteStore } from "../store.ts";
import type { TraceEvent } from "./event-types.ts";
import { indexPathOf, openIndexDb } from "./index-db.ts";
import { duplicateIds } from "./store-reading.ts";
import { openTraceIndex, type TraceIndex } from "./trace-index.ts";

const event = (id: string, extra: Record<string, unknown> = {}) => ({ id, kind: "turn", source: "transcript", at: 1, session: "s", row: null, ...extra }) as unknown as TraceEvent;
const lineOf = (one: TraceEvent) => `${JSON.stringify(one)}\n`;
const linesOf = (path: string) => readFileSync(path, "utf8").split("\n").filter((line) => line !== "");
const idsOf = (path: string) => readStore(path).map((one) => one.id).sort();

/** The state a run killed at `stage` of correcting `b` leaves: the intent committed, then perhaps the append, then perhaps the blanking. */
function killedAt(stage: "intent" | "append" | "blanking") {
  const { path, index } = storeWith(event("a"), event("b"), event("c"));
  index.close();
  const offset = lineOf(event("a")).length;
  const db = openIndexDb(path);
  db.db.prepare("INSERT INTO corrections (id, offset) VALUES (?, ?)").run("b", offset);
  db.db.close();
  if (stage !== "intent") appendFileSync(path, lineOf(event("b", { row: 2 })));
  if (stage === "blanking") {
    const text = readFileSync(path, "utf8");
    writeFileSync(path, text.slice(0, offset) + "\n".repeat(lineOf(event("b")).length - 1) + text.slice(offset + lineOf(event("b")).length - 1), { flag: "r+" });
  }
  return path;
}

function storeWith(...events: TraceEvent[]) {
  const path = join(tmpDir("trace-index-"), "events.ndjson");
  writeFileSync(path, events.map(lineOf).join(""));
  return { path, index: openTraceIndex(path) };
}

function opened<T>(path: string, work: (index: TraceIndex) => T): T {
  const index = openTraceIndex(path);
  try {
    return work(index);
  } finally {
    index.close();
  }
}

test("HEY-403: a new id is appended, an identical copy adds nothing, and a correction leaves one line per id without rewriting the file", () => {
  const { path, index } = storeWith(event("a"), event("b"));
  const before = readFileSync(path, "utf8");
  assert.deepEqual(index.upsert([event("a"), event("c")]), { added: 1, superseded: 0, skipped: 1 });
  assert.deepEqual(index.upsert([event("a", { row: 9 })]), { added: 0, superseded: 1, skipped: 0 });
  const after = readFileSync(path, "utf8");
  assert.equal(after.length, before.length + lineOf(event("c")).length + lineOf(event("a", { row: 9 })).length, "nothing moved: the old line is newlines of its own length");
  assert.equal(after.slice(0, lineOf(event("a")).length), "\n".repeat(lineOf(event("a")).length));
  assert.deepEqual(linesOf(path), [event("b"), event("c"), event("a", { row: 9 })].map((one) => JSON.stringify(one)));
  assert.equal(duplicateIds(path).extra, 0);
  assert.equal(index.duplicates().extra, 0);
});

test("HEY-403: the duplicates the index reports are `duplicateIds`'s, planted before the index exists and after", () => {
  const { path, index } = storeWith(event("a"), event("b"), event("a"), event("b", { row: 1 }));
  appendFileSync(path, lineOf(event("b", { row: 2 })) + lineOf(event("c")) + lineOf(event("c")));
  const found = index.duplicates();
  const full = duplicateIds(path);
  assert.equal(full.extra, 4, "positive control: the file does hold them");
  assert.deepEqual([[...found.ids].sort(), found.extra], [[...full.ids].sort(), full.extra]);
  index.upsert([event("c", { row: 3 })]);
  assert.deepEqual([index.duplicates().extra, duplicateIds(path).extra], [4, 4], "a correction replaces the last copy only, so the others are still reported");
});

for (const [stage, row] of [["intent", null], ["append", 2], ["blanking", 2]] as const) {
  test(`HEY-403: a run killed after the ${stage} of a correction leaves one line per id and loses none, once the next run has read the store`, () => {
    const path = killedAt(stage);
    opened(path, (index) => {
      assert.equal(index.duplicates().extra, 0);
      assert.deepEqual(idsOf(path), ["a", "b", "c"]);
      assert.equal(linesOf(path).length, 3);
      assert.equal(readStore(path).find((one) => one.id === "b")?.row, row);
    });
  });
}

test("HEY-403: a line the receiver appends while the store is open is indexed by the next write, and is not appended again", () => {
  const { path, index } = storeWith(event("a"));
  appendFileSync(path, lineOf(event("otel:1", { kind: "api_request" })));
  assert.deepEqual(index.upsert([event("otel:1", { kind: "api_request" }), event("b")]), { added: 1, superseded: 0, skipped: 1 });
  assert.equal(linesOf(path).length, 3);
});

test("HEY-403: two ingests of one store add each event once and correct it once", () => {
  const { path, index } = storeWith(event("a"));
  const other = openTraceIndex(path);
  const batch = [event("a", { row: 4 }), event("b")];
  assert.deepEqual(index.upsert(batch), { added: 1, superseded: 1, skipped: 0 });
  assert.deepEqual(other.upsert(batch), { added: 0, superseded: 0, skipped: 2 });
  assert.equal(linesOf(path).length, 2);
  assert.equal(duplicateIds(path).extra, 0);
});

test("HEY-403: an older release writing the store (append, correction, rewrite) is read into a new index, and no event is lost", () => {
  const { path, index } = storeWith(event("a"), event("b"));
  index.upsert([event("a", { row: 1 })]);
  const old = openStore(path);
  appendToStore(old, [event("c"), event("b", { row: 5 })]);
  rewriteStore(path);
  assert.equal(index.upsert([event("d")]).added, 1);
  assert.match(index.rebuilt() ?? "", /replaced|shorter/, "a file renamed over the store can be given the old inode again, and is then told by its length");
  assert.deepEqual(idsOf(path), ["a", "b", "c", "d"]);
  assert.deepEqual(index.upsert([event("a", { row: 1 }), event("b", { row: 5 }), event("c"), event("d")]), { added: 0, superseded: 0, skipped: 4 });
});

test("HEY-403: an index of another version, one for a longer file, and a file that is no database are each built again", () => {
  const { path, index } = storeWith(event("a"), event("b"));
  index.close();
  const db = openIndexDb(path);
  db.db.exec("PRAGMA user_version = 99");
  db.db.close();
  opened(path, (again) => assert.match(again.rebuilt() ?? "", /version 99/));
  writeFileSync(path, lineOf(event("a")), { flag: "r+" });
  writeFileSync(path, lineOf(event("a")));
  opened(path, (again) => {
    assert.equal(again.rebuilt(), "the store is shorter than what was indexed");
    assert.equal(again.has("b"), false);
  });
  writeFileSync(indexPathOf(path), "not a database, however long a page of it would be".repeat(100));
  opened(path, (again) => assert.equal(again.has("a"), true));
});
