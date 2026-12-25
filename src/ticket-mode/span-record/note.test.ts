// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a pool context over a temporary state folder
/** HEY-48: the pass records every registered check, keeps the record between passes, and one check's failure stops neither the others nor the pass. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attemptAsync } from "../../lib/attempt.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { SpanCheck } from "./checks.ts";
import { loadSpanRecord, spanRecordPath } from "./file.ts";
import { flushAllSpans, flushSpans, noteSpans } from "./note.ts";

const MIN = 60_000;
const AT = Date.parse("2026-12-17T09:00:00Z");
const check = (file: string, openNow: SpanCheck["openNow"]): SpanCheck => ({ check: `T#${file}`, row: "T check", file, limitMs: 30 * MIN, keepFromMs: 0, openNow, spanWords: ({ id }) => id });
const HELD = { id: "A11-253", label: "A11-253 (queuing it), holding back A11-254" };

/** A pool context whose state folder holds its tickets directory. */
function pool(): { ctx: PoolContext; stateDir: string } {
  const stateDir = tmpDir("span-note-");
  mkdirSync(join(stateDir, "tickets"), { recursive: true });
  return { ctx: { settings: { stateDir } } as PoolContext, stateDir };
}

/** What the pass says on stderr while `work` runs. */
async function said(work: () => Promise<void>): Promise<string[]> {
  const { lines, restore } = captureStderr();
  await attemptAsync(work);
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

test("HEY-48: a span runs from the pass that finds it to the pass that does not, and the file holds it", async () => {
  const { ctx, stateDir } = pool();
  const only = check("one.json", ({ at }) => (at <= AT + 12 * MIN ? [HELD] : []));
  noteSpans(ctx, { queue: emptyQueue(1), at: AT }, [only]);
  noteSpans(ctx, { queue: emptyQueue(1), at: AT + 12 * MIN }, [only]);
  noteSpans(ctx, { queue: emptyQueue(1), at: AT + 12 * MIN + 1 }, [only]);
  assert.equal(existsSync(spanRecordPath(stateDir, "one.json")), false, "the pass writes nothing: the minute's flush does");
  await flushSpans(ctx);
  const record = await loadSpanRecord(spanRecordPath(stateDir, "one.json"));
  assert.deepEqual(record?.spans.map(({ id, since, until }) => [id, until - since]), [["A11-253", 12 * MIN + 1]]);
});

test("HEY-48: the record is held between passes: a restarted pool picks up an open span with its start", async () => {
  const { ctx, stateDir } = pool();
  const only = check("one.json", () => [HELD]);
  noteSpans(ctx, { queue: emptyQueue(1), at: AT }, [only]);
  await flushSpans(ctx);
  const restarted = { settings: { stateDir } } as PoolContext;
  noteSpans(restarted, { queue: emptyQueue(1), at: AT + 3 * MIN }, [only]);
  await flushSpans(restarted);
  assert.equal((await loadSpanRecord(spanRecordPath(stateDir, "one.json")))?.open["A11-253"]?.since, AT);
});

test("HEY-48: one check that fails is said once and leaves the others recorded, and the pass is not stopped", async () => {
  const { ctx, stateDir } = pool();
  const broken = check("broken.json", () => { throw new Error("detector broke"); });
  const fine = check("fine.json", () => [HELD]);
  const lines = await said(async () => {
    noteSpans(ctx, { queue: emptyQueue(1), at: AT }, [broken, fine]);
    noteSpans(ctx, { queue: emptyQueue(1), at: AT + MIN }, [broken, fine]);
    await flushSpans(ctx);
  });
  assert.equal(lines.filter((line) => line.includes("detector broke")).length, 1);
  assert.equal(existsSync(spanRecordPath(stateDir, "broken.json")), false);
  assert.equal((await loadSpanRecord(spanRecordPath(stateDir, "fine.json")))?.open["A11-253"]?.since, AT);
});

test("HEY-48: a record that cannot be read is moved aside, said once, and a new record begins", async () => {
  const { ctx, stateDir } = pool();
  const path = spanRecordPath(stateDir, "one.json");
  writeFileSync(path, "not a record");
  const lines = await said(async () => {
    noteSpans(ctx, { queue: emptyQueue(1), at: AT }, [check("one.json", () => [])]);
    await flushSpans(ctx);
  });
  assert.equal(lines.filter((line) => line.includes("cannot be read")).length, 1);
  const aside = readdirSync(join(stateDir, "tickets")).filter((name) => name.startsWith("one.json.unreadable-"));
  assert.equal(aside.length, 1);
  assert.equal(readFileSync(join(stateDir, "tickets", aside[0]!), "utf8"), "not a record");
  assert.equal((await loadSpanRecord(path))?.since, AT);
});

test("HEY-48: a state folder that is not there is not made by a pass", async () => {
  const stateDir = join(tmpDir("span-none-"), "state");
  const ctx = { settings: { stateDir } } as PoolContext;
  noteSpans(ctx, { queue: emptyQueue(1), at: AT }, [check("one.json", () => [HELD])]);
  await flushSpans(ctx);
  assert.equal(existsSync(stateDir), false);
});

test("HEY-48: the board's own pass records its reading, and the minute's flush writes the file", async () => {
  const fixture = poolFixture({ now: () => AT });
  mkdirSync(fixture.settings.stateDir, { recursive: true });
  await fixture.pool.tick();
  await flushAllSpans();
  const record = await loadSpanRecord(spanRecordPath(fixture.settings.stateDir, "no-run-spans.json"));
  assert.deepEqual([record?.since, record?.covered, record?.spans], [AT, [{ from: AT, to: AT }], []]);
});

test("HEY-48: a reading folded in while a write is under way is not lost to it", async () => {
  const { ctx, stateDir } = pool();
  const only = check("one.json", ({ at }) => (at <= AT + MIN ? [HELD] : []));
  noteSpans(ctx, { queue: emptyQueue(1), at: AT }, [only]);
  const flushing = flushSpans(ctx);
  noteSpans(ctx, { queue: emptyQueue(1), at: AT + 5 * MIN }, [only]);
  await flushing;
  await flushSpans(ctx);
  const record = await loadSpanRecord(spanRecordPath(stateDir, "one.json"));
  assert.deepEqual(record?.spans.map(({ since, until }) => [since, until]), [[AT, AT + 5 * MIN]]);
});
