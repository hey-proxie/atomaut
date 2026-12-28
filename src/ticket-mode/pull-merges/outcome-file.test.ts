/**
 * HEY-171: once every pull request of a finished run has ended, the board adds `merged` and `closed` to the run's `outcome.json`, beside what the worker wrote, once, atomically, and never to a run that has not finished.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import * as promises from "node:fs/promises";
import { dirname } from "node:path";
import { checkOutcome } from "../ticket-source/outcome.ts";
import { board, COMMIT, pullUrl, REPOSITORY, T0 } from "./fixture.ts";
import { settledPulls } from "./outcome-file.ts";
import type { OutcomeFiles } from "./outcome-file.types.ts";
import type { BeforeCall, FileCall } from "./outcome-file.test.types.ts";
import type { MergedPull } from "../ticket-source/outcome.types.ts";
import { duringBoardStop } from "../pool/board-stop.ts";
import { syncPullMerges } from "./sweep.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { mergedFields } from "../queue/run-log.ts";

const MERGED_AT = "2026-12-17T11:42:10Z";
const CLOSED_AT = "2026-12-17T12:00:00Z";
const read = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;

test("HEY-171: the rewritten outcome.json keeps every field the worker wrote and adds merged and closed", async () => {
  const made = board([{ key: "A-1", pulls: [121, 122] }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "merged", ended: { mergedAt: MERGED_AT, mergeCommit: COMMIT } });
  made.codeHost.seedPull(REPOSITORY, 122, { state: "closed", ended: { closedAt: CLOSED_AT } });
  await syncPullMerges(made.ctx);
  assert.deepEqual(read(made.outcomePath("A-1")), {
    kind: "ready-pr", prs: [{ repo: "r", url: pullUrl(121) }, { repo: "r", url: pullUrl(122) }], reason: "Opened PR 121, 122",
    merged: [{ url: pullUrl(121), commit: COMMIT, at: MERGED_AT }], closed: [{ url: pullUrl(122), at: CLOSED_AT }],
  });
});

test("HEY-171: the file is written once: a second pass does not write it again, and the file's own time shows it", async () => {
  const made = board([{ key: "A-1", pulls: [121] }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "merged", ended: { mergedAt: MERGED_AT, mergeCommit: COMMIT } });
  await syncPullMerges(made.ctx);
  const first = statSync(made.outcomePath("A-1")).mtimeMs;
  await new Promise((resolve) => setTimeout(resolve, 20));
  await syncPullMerges(made.ctx);
  assert.equal(statSync(made.outcomePath("A-1")).mtimeMs, first);
  const directory = dirname(made.outcomePath("A-1"));
  assert.deepEqual(readdirSync(directory), ["outcome.json"], "no temporary file is left beside it");
});

test("HEY-171: the rewritten file keeps the time it had, so the pool never reads the board's write as the worker's new outcome", async () => {
  const made = board([{ key: "A-1", pulls: [121] }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "merged", ended: { mergedAt: MERGED_AT, mergeCommit: COMMIT } });
  const old = new Date(T0 - 60 * 60_000);
  utimesSync(made.outcomePath("A-1"), old, old);
  await syncPullMerges(made.ctx);
  const outcomePath = made.outcomePath("A-1");
  assert.equal(JSON.parse(readFileSync(outcomePath, "utf8")).merged.length, 1, "it was written");
  assert.equal(statSync(made.outcomePath("A-1")).mtimeMs, old.getTime());
});

test("HEY-171: a file that already carries the same lists is not written again, even by a board that never wrote it", async () => {
  const made = board([{ key: "A-1", pulls: [121], states: { 121: "merged" } }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "merged", ended: { mergedAt: MERGED_AT, mergeCommit: COMMIT } });
  await syncPullMerges(made.ctx);
  const written = readFileSync(made.outcomePath("A-1"), "utf8");
  const again = board([{ key: "A-1", pulls: [121], states: { 121: "merged" } }]);
  again.codeHost.seedPull(REPOSITORY, 121, { state: "merged", ended: { mergedAt: MERGED_AT, mergeCommit: COMMIT } });
  writeFileSync(again.outcomePath("A-1"), written);
  const before = statSync(again.outcomePath("A-1")).mtimeMs;
  await new Promise((resolve) => setTimeout(resolve, 20));
  await syncPullMerges(again.ctx);
  assert.equal(statSync(again.outcomePath("A-1")).mtimeMs, before);
});

test("HEY-171: a run that is not finished never has its file touched, and neither does a folder with no outcome.json", async () => {
  const made = board([{ key: "A-1", pulls: [121] }, { key: "A-2", pulls: [122], states: { 122: "merged" } }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "merged", ended: { mergeCommit: COMMIT } });
  made.codeHost.seedPull(REPOSITORY, 122, { state: "merged", ended: { mergeCommit: COMMIT } });
  const running = made.store.get().entries.map((entry) => (entry.ticket.key === "A-1" ? { ...entry, phase: "running" as const } : entry));
  made.store.set({ ...made.store.get(), entries: running });
  const worker = readFileSync(made.outcomePath("A-1"), "utf8");
  writeFileSync(made.outcomePath("A-2"), "");
  await syncPullMerges(made.ctx);
  assert.equal(readFileSync(made.outcomePath("A-1"), "utf8"), worker);
  assert.equal(readFileSync(made.outcomePath("A-2"), "utf8"), "", "a file that is no JSON object is the worker's to fix");
});

test("HEY-171: nothing is written while a pull request of the run is still open, or while a merged one's commit is unread", async () => {
  const made = board([{ key: "A-1", pulls: [121, 122] }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "merged", ended: { mergeCommit: COMMIT } });
  made.codeHost.seedPull(REPOSITORY, 122, { state: "open" });
  const worker = readFileSync(made.outcomePath("A-1"), "utf8");
  await syncPullMerges(made.ctx);
  assert.equal(readFileSync(made.outcomePath("A-1"), "utf8"), worker, "one pull request is open");
  made.codeHost.seedPull(REPOSITORY, 122, { state: "merged", ended: { mergeCommit: COMMIT } });
  made.clock.now += 11 * 60_000;
  await syncPullMerges(made.ctx);
  const { merged } = read(made.outcomePath("A-1"));
  assert.equal(Array.isArray(merged) ? merged.length : null, 2);
});

test("HEY-171: the rewritten file reads exact through checkOutcome, and its kind is the worker's", async () => {
  const made = board([{ key: "A-1", pulls: [121] }, { key: "A-2", pulls: [122], kind: "needs-human" }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "merged", ended: { mergeCommit: COMMIT } });
  made.codeHost.seedPull(REPOSITORY, 122, { state: "merged", ended: { mergeCommit: COMMIT } });
  await syncPullMerges(made.ctx);
  const ready = checkOutcome(readFileSync(made.outcomePath("A-1"), "utf8"));
  const asked = checkOutcome(readFileSync(made.outcomePath("A-2"), "utf8"));
  assert.deepEqual([ready.ok && ready.exact, ready.ok && ready.outcome.kind, asked.ok && asked.exact, asked.ok && asked.outcome.kind], [true, "ready-pr", true, "needs-human"]);
});

test("HEY-171: settledPulls says nothing for a run with no pull request, an open one or an unread commit, and lists the merged and the closed otherwise", () => {
  const entry = { pullStates: { [pullUrl(1)]: "merged", [pullUrl(2)]: "closed" }, outcome: { kind: "ready-pr", prs: [{ repo: "r", url: pullUrl(1) }, { repo: "r", url: pullUrl(2) }] } } as unknown as Entry;
  const merged = (commit: string | "unread" | null = "unread"): RunEvent => ({ kind: "merged", url: pullUrl(1), at: 1, ...(commit === "unread" ? {} : mergedFields({ commit, mergedAt: MERGED_AT })) });
  assert.equal(settledPulls({ ...entry, outcome: { kind: "checked", reason: "x" } } as unknown as Entry, [merged(COMMIT)], new Map()), null, "no pull request");
  const closeUnread = new Map([[pullUrl(2), null]]);
  assert.equal(settledPulls(entry, [merged()], closeUnread), null, "the commit is unread");
  assert.equal(settledPulls(entry, [merged(COMMIT)], new Map()), null, "the close time is unread");
  assert.deepEqual(settledPulls(entry, [merged(null)], closeUnread), { merged: [{ url: pullUrl(1), commit: null, at: MERGED_AT }], closed: [{ url: pullUrl(2), at: null }] });
});

/** The real file calls, each counted by name. */
function counted() {
  const calls: Record<keyof OutcomeFiles, string[]> = { readFile: [], rename: [], rm: [], stat: [], utimes: [], writeFile: [] };
  const names = Object.keys(calls) as (keyof OutcomeFiles)[];
  const files = Object.fromEntries(names.map((name) => [name, (...all: unknown[]) => {
    calls[name].push(String(all[0]));
    return (promises[name] as FileCall)(...all);
  }])) as unknown as OutcomeFiles;
  return { files, calls };
}

/** `files`, with `before` run ahead of its call `name`. */
const hooked = (files: OutcomeFiles, name: keyof OutcomeFiles, before: BeforeCall): OutcomeFiles => ({
  ...files,
  [name]: async (...all: unknown[]) => {
    await before();
    return (files[name] as FileCall)(...all);
  },
});

/** A board of `count` finished runs, each with one merged pull request whose commit the run log already holds, so no pass asks the code host; `extra` are the other pull requests the log holds as merged. */
function mergedBoard(count: number, extra: readonly number[] = []) {
  const runs = Array.from({ length: count }, (_, at) => ({ key: `A-${at + 1}`, number: 100 + at }));
  const runLog = Object.fromEntries(runs.map(({ key, number }) => [key, [number, ...extra].map((each) => ({ at: T0, kind: "merged" as const, url: pullUrl(each), ...mergedFields({ commit: COMMIT, mergedAt: MERGED_AT }) }))]));
  return board(runs.map(({ key, number }) => ({ key, pulls: [number], states: { [number]: "merged" } })), { runLog });
}

/** The addresses the outcome file of `key`, on the board `made`, lists as merged, or null while it lists none. */
const mergedIn = (made: ReturnType<typeof board>, key: string): string[] | null => (read(made.outcomePath(key)).merged as MergedPull[] | undefined)?.map(({ url }) => url) ?? null;

/** Gives the run `A-1` of `made` a second merged pull request, 200, as the queue holds it. */
function addPull(made: ReturnType<typeof board>): void {
  const queue = made.store.get();
  const entries = queue.entries.map((entry) => ({
    ...entry, pullStates: { ...entry.pullStates, [pullUrl(200)]: "merged" as const },
    outcome: { kind: "ready-pr" as const, prs: [{ repo: "r", url: pullUrl(100) }, { repo: "r", url: pullUrl(200) }], reason: "two" },
  }));
  made.store.set({ ...queue, entries });
}

test("HEY-512: a sweep over 200 ended runs with nothing new reads no outcome file the second time", async () => {
  const made = mergedBoard(200);
  const first = counted();
  await syncPullMerges(made.ctx, first.files);
  assert.equal(first.calls.readFile.length, 200);
  const second = counted();
  await syncPullMerges(made.ctx, second.files);
  assert.deepEqual([second.calls.readFile.length, second.calls.stat.length], [0, 0]);
});

test("HEY-512: two sweeps at once write each run's file once, and every file has its list", async () => {
  const made = mergedBoard(5);
  const { files, calls } = counted();
  await Promise.all([syncPullMerges(made.ctx, files), syncPullMerges(made.ctx, files)]);
  assert.deepEqual([calls.readFile.length, calls.rename.length], [5, 5]);
  assert.deepEqual([1, 2, 3, 4, 5].map((at) => mergedIn(made, `A-${at}`)), [0, 1, 2, 3, 4].map((at) => [pullUrl(100 + at)]));
});

test("HEY-512: a list that changed while a sweep read is not written over by the older one, and a second sweep writes the newer", async () => {
  const made = mergedBoard(1, [200]);
  const { files, calls } = counted();
  const reading: PromiseWithResolvers<void> = Promise.withResolvers();
  const go: PromiseWithResolvers<void> = Promise.withResolvers();
  const first = syncPullMerges(made.ctx, hooked(files, "readFile", () => { reading.resolve(); return go.promise; }));
  await reading.promise;
  addPull(made);
  const second = syncPullMerges(made.ctx, files);
  go.resolve();
  await first;
  await second;
  assert.deepEqual(mergedIn(made, "A-1"), [pullUrl(100), pullUrl(200)]);
  assert.equal(calls.rename.length, 1, "the older list was never renamed into place");
});

test("HEY-512: an outcome the worker writes between the read and the rename stays, and the next sweep adds the lists to it", async () => {
  const made = mergedBoard(1);
  const path = made.outcomePath("A-1");
  const worker = `${JSON.stringify({ kind: "checked", reason: "the worker's newer words" })}\n`;
  await syncPullMerges(made.ctx, hooked(counted().files, "utimes", () => writeFileSync(path, worker)));
  assert.equal(readFileSync(path, "utf8"), worker);
  assert.deepEqual(readdirSync(dirname(path)), ["outcome.json"]);
  await syncPullMerges(made.ctx);
  assert.deepEqual([read(path).reason, mergedIn(made, "A-1")], ["the worker's newer words", [pullUrl(100)]]);
});

test("HEY-512: a file that was replaced by one of the same time and size is left alone", async () => {
  const made = mergedBoard(1);
  const path = made.outcomePath("A-1");
  const { atime, mtime } = statSync(path);
  const other = readFileSync(path, "utf8").replace("Opened PR 100", "Opened PR 999");
  await syncPullMerges(made.ctx, hooked(counted().files, "utimes", () => {
    writeFileSync(`${path}.other`, other);
    utimesSync(`${path}.other`, atime, mtime);
    return promises.rename(`${path}.other`, path);
  }));
  assert.equal(readFileSync(path, "utf8"), other);
});

test("HEY-512: a run that stops being finished while its file is read has nothing written", async () => {
  const made = mergedBoard(1);
  const worker = readFileSync(made.outcomePath("A-1"), "utf8");
  await syncPullMerges(made.ctx, hooked(counted().files, "readFile", () => {
    const queue = made.store.get();
    made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, phase: "starting" as const })) });
  }));
  assert.equal(readFileSync(made.outcomePath("A-1"), "utf8"), worker);
});

test("HEY-512: a file removed while it is written is not put back, and a missing one is not read again", async () => {
  const made = mergedBoard(1);
  const path = made.outcomePath("A-1");
  await syncPullMerges(made.ctx, hooked(counted().files, "utimes", () => rmSync(path)));
  assert.deepEqual(readdirSync(dirname(path)), []);
  const next = counted();
  await syncPullMerges(made.ctx, next.files);
  await syncPullMerges(made.ctx, next.files);
  assert.deepEqual([next.calls.stat.length, next.calls.readFile.length], [1, 0]);
});

test("HEY-512: a read that fails is tried again at the next sweep", async () => {
  const made = mergedBoard(1);
  const path = made.outcomePath("A-1");
  const worker = readFileSync(path, "utf8");
  rmSync(path);
  mkdirSync(path);
  await syncPullMerges(made.ctx);
  rmSync(path, { recursive: true });
  writeFileSync(path, worker);
  await syncPullMerges(made.ctx);
  assert.deepEqual(mergedIn(made, "A-1"), [pullUrl(100)]);
});

test("HEY-512: a file that cannot be looked at is tried again at the next sweep", async () => {
  const made = mergedBoard(1);
  const refused = hooked(counted().files, "stat", () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); });
  await syncPullMerges(made.ctx, refused);
  await syncPullMerges(made.ctx);
  assert.deepEqual(mergedIn(made, "A-1"), [pullUrl(100)]);
});

test("HEY-512: a stopping board begins no further outcome file", async () => {
  const made = mergedBoard(3);
  const { files, calls } = counted();
  await duringBoardStop(() => syncPullMerges(made.ctx, files));
  assert.equal(calls.stat.length, 0);
});

test("HEY-512: a batch's run, whose file several tickets share, is not written", async () => {
  const made = mergedBoard(1);
  const queue = made.store.get();
  made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, batch: "batch-1" })) });
  const { files, calls } = counted();
  await syncPullMerges(made.ctx, files);
  assert.equal(calls.stat.length, 0);
});
