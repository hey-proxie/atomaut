/**
 * Fixtures only: nothing here reads `~/.cache/atomaut`, GitHub or a transcript, and the store is a scratch one beside a scratch state.
 * A sum over the store's lines is a sum over its events only because each id is kept once.
 * The rewrite is synchronous, so a second writer that is still writing must be on another thread.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- no test here calls `gh`; the CLI cases run `trace.ts compact-store` in this process against a scratch store
import assert from "node:assert/strict";
import { appendFileSync, closeSync, existsSync, openSync, readdirSync, readFileSync, statSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { once } from "node:events";
import { test } from "node:test";
import { stateFileFor, loadState, emptyState, saveState, STATE_VERSION } from "../../trace/ingest/ingest-state.ts";
import { appendToStore, compactStore, openStore, readStore, rewriteStore } from "../../trace/store.ts";
import type { RewriteStage } from "../../trace/store.ts";
import { mainOrReportStop } from "../../trace/trace.ts";
import { asProgram, crashingAsNode, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { DIRTY, event, line, scratch, write } from "./trace-store-compact.test.support.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

const TRACE = new URL("../../commands/trace/trace-cli.ts", import.meta.url);

const lines = (path: string) => readFileSync(path, "utf8").split("\n").filter((text) => text !== "");
const idsOnDisk = (path: string) => lines(path).map((text) => JSON.parse(text).id as string);
const EVENT_A = event("a", { tokens: 1 });
const EVENT_B = event("b", { tokens: 2 });
const EVENT_C = event("c", { tokens: 3 }, "wake");
const EVENT_A_CORRECTED = event("a", { tokens: 10 });

test("appending a differing copy of an id leaves ONE line for that id on disk, and readStore returns the same events as the log it replaces", () => {
  const { dir, store } = scratch();
  write(store, [EVENT_A, EVENT_B, EVENT_C]);
  const oracle = join(dir, "oracle.ndjson");
  write(oracle, [EVENT_A, EVENT_B, EVENT_C, EVENT_A_CORRECTED]);
  assert.deepEqual(idsOnDisk(oracle), ["a", "b", "c", "a"], "positive control: the log keeps the superseded line, which is the defect");
  const open = openStore(store);
  assert.deepEqual(appendToStore(open, [EVENT_A_CORRECTED]), { added: 0, superseded: 1, skipped: 0 });
  assert.deepEqual(idsOnDisk(store), ["b", "c", "a"], "each id once, `a` at the position of its last copy");
  assert.deepEqual(readStore(store), readStore(oracle));
  assert.deepEqual(readStore(store).map((storedEvent) => (storedEvent as any).tokens), [2, 3, 10]);
  assert.deepEqual(readdirSync(dir).toSorted(compareCodeUnits), ["events.ndjson", "oracle.ndjson"], "no temp file is left");
});

test("negative control: appending only new ids leaves the earlier lines byte-for-byte as they were, and the file is not replaced", () => {
  const { store } = scratch();
  write(store, [EVENT_A, EVENT_B]);
  const before = readFileSync(store);
  const inode = statSync(store).ino;
  const open = openStore(store);
  assert.deepEqual(appendToStore(open, [EVENT_C, EVENT_B]), { added: 1, superseded: 0, skipped: 1 });
  const after = readFileSync(store);
  assert.ok(after.subarray(0, before.length).equals(before), "the earlier bytes are unchanged");
  assert.equal(after.subarray(before.length).toString("utf8"), line(EVENT_C));
  assert.equal(statSync(store).ino, inode, "an append, not a rewrite: the same file");
});

test("a store already holding an id twice has it once after the first superseding append", () => {
  const { store } = scratch();
  write(store, [EVENT_A, EVENT_B, EVENT_A_CORRECTED, EVENT_C]);
  assert.deepEqual(idsOnDisk(store), ["a", "b", "a", "c"]);
  const open = openStore(store);
  appendToStore(open, [event("b", { tokens: 20 })]);
  assert.deepEqual(idsOnDisk(store), ["a", "c", "b"], "the old duplicate of `a` went with the rewrite, `a` kept its LAST copy's place");
  assert.equal((readStore(store)[0] as any).tokens, 10);
});

/** A second writer as the receiver is: `appendFileSync` of one line, at the stage of the rewrite named. */
const RECEIVER = event("from-receiver", { tokens: 99 }, "api_request");

for (const stage of ["scanned", "written"] as RewriteStage[]) {
  test(`a line appended by a second writer while a rewrite runs (after it ${stage === "scanned" ? "read the file" : "wrote the temp file"}) is still in the file afterwards, once`, () => {
    const { dir, store } = scratch();
    write(store, [EVENT_A, EVENT_B, EVENT_A_CORRECTED]);
    let fired = 0;
    const count = rewriteStore(store, { during: (at) => {
      if (at !== stage) return;
      fired += 1;
      appendFileSync(store, line(RECEIVER));
    } });
    assert.equal(fired, 1, "positive control: the writer did run during the rewrite");
    assert.deepEqual([count.removed, count.byKind], [1, { turn: 1 }]);
    assert.deepEqual(idsOnDisk(store), ["b", "a", "from-receiver"]);
    assert.deepEqual(readdirSync(dir), ["events.ndjson"]);
  });
}

function rewriteWithOpenReceiver(store: string): void {
  const receiver = openSync(store, "a");
  try {
    rewriteStore(store, { during: (at) => {
      if (at === "renamed") writeSync(receiver, line(RECEIVER));
    } });
  } finally {
    closeSync(receiver);
  }
}

test("a line a second writer appended to the OLD file after the rename (it had the file open) is carried to the new one", () => {
  const { store } = scratch();
  write(store, [EVENT_A, EVENT_A_CORRECTED, EVENT_B]);
  rewriteWithOpenReceiver(store);
  assert.deepEqual(idsOnDisk(store), ["a", "b", "from-receiver"]);
});

/** Appends the rest of a line 100 ms on, from a thread of its own, so it writes while the synchronous rewrite waits. */
const LATE_WRITER = `const { workerData: [path, rest] } = require("node:worker_threads");
setTimeout(() => require("node:fs").appendFileSync(path, rest), 100);`;

test("a line the second writer is still writing (no newline yet) is not copied half: the rewrite waits for its end", async () => {
  const { store } = scratch();
  write(store, [EVENT_A, EVENT_A_CORRECTED]);
  const whole = line(RECEIVER);
  const half = Math.floor(whole.length / 2);
  let writer: Worker | undefined;
  const rewritten = rewriteStore(store, { during: (at) => {
    if (at !== "scanned") return;
    appendFileSync(store, whole.slice(0, half));
    writer = new Worker(LATE_WRITER, { eval: true, workerData: [store, whole.slice(half)] });
  } });
  assert.ok(writer, "positive control: the half line was written during the rewrite");
  await once(writer, "exit");
  assert.equal(rewritten.removed, 1);
  assert.deepEqual(idsOnDisk(store), ["a", "from-receiver"], "the line is whole");
});

test("a rewrite that finds the file replaced under it by another rewrite starts again from the new file, and loses nothing of it", () => {
  const { store } = scratch();
  write(store, [EVENT_A, EVENT_B, EVENT_A_CORRECTED]);
  let isReplaced = false;
  const count = rewriteStore(store, { during: (at) => {
    if (at !== "written" || isReplaced) return;
    isReplaced = true;
    rewriteStore(store);
    appendFileSync(store, line(event("late", {}, "wake")));
  } });
  assert.ok(isReplaced);
  assert.equal(count.distinct, 3);
  assert.deepEqual(idsOnDisk(store), ["b", "a", "late"]);
});

test("a store whose last line is not a line (no newline, never completed) is refused and left as it was", () => {
  const { dir, store } = scratch();
  writeFileSync(store, `${line(EVENT_A)}${line(EVENT_A_CORRECTED)}{"id":"half`);
  const before = readFileSync(store);
  assert.throws(() => rewriteStore(store), /ends in a line with no newline/);
  assert.ok(readFileSync(store).equals(before));
  assert.deepEqual(readdirSync(dir), ["events.ndjson"]);
});

/**
 * `trace.ts compact-store ...` in this process, through the entry the program runs. The program itself is started once, in `trace-store-compact.e2e.test.ts`.
 * @param arguments_ the compact-store arguments, such as `--store` and `--dry-run`
 */
async function cli(...arguments_: string[]) {
  const run = await inProcess(asProgram(TRACE, ["compact-store", ...arguments_], crashingAsNode(mainOrReportStop)));
  return { status: run.status, out: run.stdout, err: run.stderr };
}

test("compact-store on three copies of one id and two of another leaves lines equal to distinct ids, writes the backup first, and keeps the state valid", async () => {
  const { store } = scratch();
  write(store, DIRTY);
  const original = readFileSync(store);
  const events = readStore(store);
  saveState(stateFileFor(store), { ...emptyState({ now: 5, since: 0 }), storeBytes: original.length });
  assert.equal(loadState({ statePath: stateFileFor(store), storePath: store, now: 5, since: 0 }).coldStart, null, "positive control: the state is trusted before");
  const run = await cli("--store", store);
  assert.equal(run.status, 0, run.err);
  const backup = `${store}.bak-${new Date().toISOString().slice(0, 10)}`;
  assert.ok(existsSync(backup), "the backup is named for the store and the UTC date");
  assert.ok(readFileSync(backup).equals(original), "and holds the bytes the store had before the rewrite");
  assert.equal(lines(store).length, 3);
  assert.deepEqual(idsOnDisk(store), ["z", "y", "x"], "each id once, at the position of its last copy");
  assert.deepEqual(readStore(store), events, "readStore returns the same events in the same order");
  assert.match(run.out, /before: 6 lines, 3 distinct ids, 3 lines to remove/);
  assert.match(run.out, /after: 3 lines, 3 distinct ids, 0 lines removable/);
  assert.ok(run.out.indexOf("backup:") < run.out.indexOf("after:"));
  const state = loadState({ statePath: stateFileFor(store), storePath: store, now: 5, since: 0 });
  assert.equal(state.coldStart, null, "the state recorded the old size, and the smaller store is still trusted");
  assert.equal(state.state.storeBytes, statSync(store).size);
  assert.equal(state.state.version, STATE_VERSION);
});

test("compact-store on a store with nothing to remove writes no backup and does not rewrite", async () => {
  const { dir, store } = scratch();
  write(store, [EVENT_A, EVENT_B]);
  const inode = statSync(store).ino;
  const run = await cli("--store", store);
  assert.equal(run.status, 0, run.err);
  assert.match(run.out, /nothing to remove/);
  assert.equal(statSync(store).ino, inode);
  assert.deepEqual(readdirSync(dir).filter((name) => name.includes("bak")), []);
});

test("compact-store refuses to overwrite a backup of the same day, and leaves the store as it was", async () => {
  const { store } = scratch();
  write(store, DIRTY);
  const original = readFileSync(store);
  const earlier = `${store}.bak-${new Date().toISOString().slice(0, 10)}`;
  writeFileSync(earlier, "an earlier backup");
  const run = await cli("--store", store);
  assert.notEqual(run.status, 0);
  assert.match(run.err, /EEXIST/);
  assert.ok(readFileSync(store).equals(original));
  assert.equal(readFileSync(earlier, "utf8"), "an earlier backup");
});

test("compact-store refuses an argument it does not know: a misspelt --dry-run must not rewrite the store", async () => {
  const { store } = scratch();
  write(store, DIRTY);
  const original = readFileSync(store);
  const run = await cli("--store", store, "--dryrun");
  assert.notEqual(run.status, 0);
  assert.match(run.err, /unknown argument/);
  assert.ok(readFileSync(store).equals(original));
});

test("compactStore says so when there is no store", () => {
  const { store } = scratch();
  assert.throws(() => compactStore({ store, dryRun: true }), /no store at/);
});
