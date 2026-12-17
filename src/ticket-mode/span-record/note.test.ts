// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a pool context over a temporary state folder
/** HEY-48: the pass records every registered check, keeps the record between passes, and one check's failure stops neither the others nor the pass. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import type { PoolContext } from "../pool-context.ts";
import { emptyQueue } from "../queue.ts";
import { poolFixture } from "../pool-fixture.ts";
import type { SpanCheck } from "./checks.ts";
import { loadSpanRecord, spanRecordPath } from "./file.ts";
import { noteSpans } from "./note.ts";

const MIN = 60_000;
const AT = Date.parse("2026-12-17T09:00:00Z");
const check = (file: string, openNow: SpanCheck["openNow"]): SpanCheck => ({ check: `T#${file}`, row: "T check", file, limitMs: 30 * MIN, keepFromMs: 0, what: "a test", openNow, spanWords: ({ id }) => id });
const HELD = { id: "A11-253", label: "A11-253 (queuing it), holding back A11-254" };

/** A pool context whose state folder holds its tickets directory. */
function pool(): { ctx: PoolContext; stateDir: string } {
  const stateDir = tmpDir("span-note-");
  mkdirSync(join(stateDir, "tickets"), { recursive: true });
  return { ctx: { settings: { stateDir } } as PoolContext, stateDir };
}

/** What the pass says on stderr while `work` runs. */
function said(work: () => void): string[] {
  const { lines, restore } = captureStderr();
  attempt(work);
  restore();
  return lines;
}

/** Take over what is written to stderr, and return the lines so far and what puts it back. */
function captureStderr(): { lines: string[]; restore: () => void } {
  const lines: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((line: string) => { lines.push(String(line)); return true; }) as typeof process.stderr.write;
  return { lines, restore: () => { process.stderr.write = write; } };
}

test("HEY-48: a span runs from the pass that finds it to the pass that does not, and the file holds it", () => {
  const { ctx, stateDir } = pool();
  let held = [HELD];
  const only = check("one.json", () => held);
  noteSpans(ctx, { queue: emptyQueue(1), at: AT }, [only]);
  noteSpans(ctx, { queue: emptyQueue(1), at: AT + 12 * MIN }, [only]);
  held = [];
  noteSpans(ctx, { queue: emptyQueue(1), at: AT + 12 * MIN + 1 }, [only]);
  const record = loadSpanRecord(spanRecordPath(stateDir, "one.json"));
  assert.deepEqual(record?.spans.map(({ id, since, until }) => [id, until - since]), [["A11-253", 12 * MIN + 1]]);
});

test("HEY-48: the record is held between passes: a restarted pool picks up an open span with its start", () => {
  const { ctx, stateDir } = pool();
  const only = check("one.json", () => [HELD]);
  noteSpans(ctx, { queue: emptyQueue(1), at: AT }, [only]);
  const restarted = { settings: { stateDir } } as PoolContext;
  noteSpans(restarted, { queue: emptyQueue(1), at: AT + 3 * MIN }, [only]);
  assert.equal((loadSpanRecord(spanRecordPath(stateDir, "one.json")))?.open["A11-253"]?.since, AT);
});

test("HEY-48: one check that fails is said once and leaves the others recorded, and the pass is not stopped", () => {
  const { ctx, stateDir } = pool();
  const broken = check("broken.json", () => { throw new Error("detector broke"); });
  const fine = check("fine.json", () => [HELD]);
  const lines = said(() => {
    noteSpans(ctx, { queue: emptyQueue(1), at: AT }, [broken, fine]);
    noteSpans(ctx, { queue: emptyQueue(1), at: AT + MIN }, [broken, fine]);
  });
  assert.equal(lines.filter((line) => line.includes("detector broke")).length, 1);
  assert.equal(existsSync(spanRecordPath(stateDir, "broken.json")), false);
  assert.equal((loadSpanRecord(spanRecordPath(stateDir, "fine.json")))?.open["A11-253"]?.since, AT);
});

test("HEY-48: a record that cannot be read is moved aside, said once, and a new record begins", () => {
  const { ctx, stateDir } = pool();
  const path = spanRecordPath(stateDir, "one.json");
  writeFileSync(path, "not a record");
  const lines = said(() => noteSpans(ctx, { queue: emptyQueue(1), at: AT }, [check("one.json", () => [])]));
  assert.equal(lines.filter((line) => line.includes("cannot be read")).length, 1);
  const aside = readdirSync(join(stateDir, "tickets")).filter((name) => name.startsWith("one.json.unreadable-"));
  assert.equal(aside.length, 1);
  assert.equal(readFileSync(join(stateDir, "tickets", aside[0]!), "utf8"), "not a record");
  assert.equal((loadSpanRecord(path))?.since, AT);
});

test("HEY-48: a state folder that is not there is not made by a pass", () => {
  const stateDir = join(tmpDir("span-none-"), "state");
  noteSpans({ settings: { stateDir } } as PoolContext, { queue: emptyQueue(1), at: AT }, [check("one.json", () => [HELD])]);
  assert.equal(existsSync(stateDir), false);
});

test("HEY-48: the board's own pass records its reading, so the file exists after a tick", async () => {
  const fixture = poolFixture({ now: () => AT });
  mkdirSync(fixture.settings.stateDir, { recursive: true });
  await fixture.pool.tick();
  const record = loadSpanRecord(spanRecordPath(fixture.settings.stateDir, "no-run-spans.json"));
  assert.deepEqual([record?.since, record?.covered, record?.spans], [AT, [{ from: AT, to: AT }], []]);
});
