/** HEY-403: the store through its index keeps one line per id, finds the duplicates `duplicateIds` finds, and finishes what a killed run left */
import assert from "node:assert/strict";
import { appendFileSync, closeSync, openSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { appendToStore, compactStore, openStore, readStore, rewriteStore } from "../store.ts";
import type { TraceEvent } from "./event-types.ts";
import { indexPathOf, openIndexDatabase } from "./index-database.ts";
import { keepAsked } from "./index-queries.ts";
import { duplicateIds, eventOfLine } from "./store-reading.ts";
import { openTraceIndex } from "./trace-index.ts";
import type { AskedCount, BlankedLineCase, OpenedIndexWork } from "./trace-index.types.ts";

const event = (id: string, extra: Record<string, unknown> = {}) => ({ id, kind: "turn", source: "transcript", at: 1, session: "s", row: null, ...extra }) as unknown as TraceEvent;
const lineOf = (one: TraceEvent) => `${JSON.stringify(one)}\n`;
const linesOf = (path: string) => readFileSync(path, "utf8").split("\n").filter((line) => line !== "");
const idsOf = (path: string) => readStore(path).map((one) => one.id).toSorted(byText);

/**
 * The order `Array#sort()` gives: by the text of each item, compared code unit by code unit.
 * @param left the first item
 * @param right the second item
 */
function byText(left: unknown, right: unknown): number {
  const [leftText, rightText] = [String(left), String(right)];
  if (leftText === rightText) return 0;
  return leftText < rightText ? -1 : 1;
}

/** The state a run killed at `stage` of correcting `b` leaves: the intent committed, then perhaps the append, then perhaps the blanking. */
function killedAt(stage: "intent" | "append" | "blanking") {
  const { path, index } = storeWith(event("a"), event("b"), event("c"));
  index.close();
  const offset = lineOf(event("a")).length;
  const database = openIndexDatabase(path);
  database.db.prepare("INSERT INTO corrections (id, offset, length) VALUES (?, ?, ?)").run("b", offset, lineOf(event("b")).length - 1);
  database.db.close();
  if (stage !== "intent") appendFileSync(path, lineOf(event("b", { row: 2 })));
  const blank = "\n".repeat(lineOf(event("b")).length - 1);
  if (stage === "blanking") writeAt(path, offset, blank);
  return path;
}

function writeAt(path: string, offset: number, text: string): void {
  const fd = openSync(path, "r+");
  try {
    writeSync(fd, text, offset);
  } finally {
    closeSync(fd);
  }
}

function storeWith(...events: TraceEvent[]) {
  const path = join(temporaryDirectory("trace-index-"), "events.ndjson");
  writeFileSync(path, events.map(lineOf).join(""));
  return { path, index: openTraceIndex(path) };
}

function opened<T>(path: string, work: OpenedIndexWork<T>): T {
  using index = openTraceIndex(path);
  return work(index);
}

test("HEY-403: a new id is appended, an identical copy adds nothing, and a correction leaves one line per id without rewriting the file", () => {
  const { path, index } = storeWith(event("a"), event("b"));
  const before = readFileSync(path, "utf8");
  assert.deepEqual(index.upsert([event("a"), event("c")]), { added: 1, superseded: 0, skipped: 1 });
  assert.deepEqual(index.upsert([event("a", { row: 9 })]), { added: 0, superseded: 1, skipped: 0 });
  const after = readFileSync(path, "utf8");
  assert.equal(after.length, before.length + lineOf(event("c")).length + lineOf(event("a", { row: 9 })).length, "nothing moved: the old line is newlines of its own length");
  const aLength = lineOf(event("a")).length;
  assert.equal(after.slice(0, aLength), "\n".repeat(aLength));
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
  assert.deepEqual([[...found.ids].toSorted(byText), found.extra], [[...full.ids].toSorted(byText), full.extra]);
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
  const database = openIndexDatabase(path);
  database.db.exec("PRAGMA user_version = 99");
  database.db.close();
  opened(path, (again) => assert.match(again.rebuilt() ?? "", /version 99/));
  writeFileSync(path, lineOf(event("a")));
  opened(path, (again) => {
    assert.equal(again.rebuilt(), "the store is shorter than what was indexed");
    assert.equal(again.has("b"), false);
  });
  writeFileSync(indexPathOf(path), "not a database, however long a page of it would be".repeat(100));
  opened(path, (again) => assert.equal(again.has("a"), true));
});

test("HEY-403: a run killed while blanking a line leaves a store that reads, once the next run has finished the blanking", () => {
  const path = killedAt("append");
  const offset = lineOf(event("a")).length;
  writeAt(path, offset, "\n".repeat(5));
  assert.throws(() => readStore(path), SyntaxError, "positive control: half a blanked line does not parse");
  opened(path, (index) => assert.equal(index.duplicates().extra, 0));
  assert.equal(linesOf(path).length, 3);
  assert.equal(readStore(path).find((one) => one.id === "b")?.row, 2);
});

test("HEY-403: the same kill when the half blanked line is the last one indexed", () => {
  const { path, index } = storeWith(event("a"), event("b"));
  index.close();
  const offset = lineOf(event("a")).length;
  const database = openIndexDatabase(path);
  database.db.prepare("INSERT INTO corrections (id, offset, length) VALUES (?, ?, ?)").run("b", offset, lineOf(event("b")).length - 1);
  database.db.close();
  appendFileSync(path, lineOf(event("b", { row: 2 })));
  writeAt(path, offset, "\n".repeat(5));
  opened(path, (again) => assert.equal(again.duplicates().extra, 0));
  assert.deepEqual(idsOf(path), ["a", "b"]);
});

test("HEY-403: a line a killed writer left half written is not joined to the next one", () => {
  const { path, index } = storeWith(event("a"));
  appendFileSync(path, lineOf(event("torn")).slice(0, 12));
  index.upsert([event("b")]);
  assert.deepEqual(idsOf(path), ["a", "b"]);
  appendFileSync(path, JSON.stringify(event("unended")));
  index.upsert([event("c")]);
  assert.deepEqual(idsOf(path), ["a", "b", "c", "unended"], "a whole event with no newline is kept");
});

test("HEY-403: a reader skips a line that was blanked after it read the start of it, and still refuses a damaged one", () => {
  const { path } = storeWith(event("a"));
  const half = Buffer.from(lineOf(event("a")).slice(0, 9));
  const fd = openSync(path, "r");
  try {
    assertSkipsOnlyBlanked(path, { fd, half });
  } finally {
    closeSync(fd);
  }
});

function assertSkipsOnlyBlanked(path: string, { fd, half }: BlankedLineCase): void {
  assert.throws(() => eventOfLine(half, { fd, offset: 0 }), SyntaxError);
  const blank = "\n".repeat(lineOf(event("a")).length);
  writeAt(path, 0, blank);
  assert.equal(eventOfLine(half, { fd, offset: 0 }), null);
}

test("HEY-403: `compact-store` reclaims the bytes corrections blanked", () => {
  const { path, index } = storeWith(event("a"), event("b"));
  index.upsert([event("a", { row: 9 })]);
  assert.match(compactStore({ store: path, dryRun: false }).join("\n"), /^blank: \d+ bytes left by corrections/m);
  assert.equal(readFileSync(path, "utf8"), [event("b"), event("a", { row: 9 })].map(lineOf).join(""));
  assert.equal(index.upsert([event("b"), event("c")]).added, 1);
});

test("HEY-403: what each wake was ruled on is forgotten when another release reads the index", () => {
  const { path, index } = storeWith(event("a"));
  const asked = () => index.locked((view) => view.statement("SELECT COUNT(*) AS held FROM asked").get() as AskedCount).held;
  index.locked((view) => keepAsked(view, "w", "evidence"));
  assert.equal(asked(), 1);
  index.locked((view) => view.statement("UPDATE meta SET value = '0.0.0' WHERE key = 'release'").run());
  opened(path, () => {});
  assert.equal(asked(), 0);
});

test("HEY-403: an index another process has locked while making it is waited for", async () => {
  const path = join(temporaryDirectory("trace-index-locked-"), "events.ndjson");
  writeFileSync(path, lineOf(event("a")));
  const holder = new Worker(`const { DatabaseSync } = require("node:sqlite"); const { parentPort, workerData } = require("node:worker_threads");
    const db = new DatabaseSync(workerData); db.exec("BEGIN EXCLUSIVE; CREATE TABLE t (x)"); parentPort.postMessage("held"); setTimeout(() => db.exec("COMMIT"), 300);`, { eval: true, workerData: indexPathOf(path) });
  await new Promise((held) => holder.once("message", held));
  opened(path, (index) => assert.equal(index.has("a"), true));
  await holder.terminate();
});

test("HEY-565: an index of version 1 is built again, the run says why, and a correction its last run died in is finished", () => {
  const path = killedAt("append");
  const database = openIndexDatabase(path);
  database.db.exec("DROP TABLE about; PRAGMA user_version = 1");
  database.db.close();
  using index = openTraceIndex(path);
  assert.equal(index.rebuilt(), "the index is of version 1, not 2");
  assert.deepEqual(idsOf(path), ["a", "b", "c"]);
  assert.equal(linesOf(path).length, 3, "the superseded line is blanked, not left as a duplicate");
  assert.equal(index.duplicates().extra, 0);
});
