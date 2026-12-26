// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a temporary state folder and the fake code host; nothing reaches `gh`
/**
 * HEY-171: once every pull request of a finished run has ended, the board adds `merged` and `closed` to the run's `outcome.json`, beside what the worker wrote, once, atomically, and never to a run that has not finished.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { checkOutcome } from "../ticket-source/outcome.ts";
import { board, COMMIT, pullUrl, REPOSITORY, T0 } from "./fixture.ts";
import { settledPulls } from "./outcome-file.ts";
import { syncPullMerges } from "./sweep.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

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
  const merged = (commit: string | "unread" | null = "unread"): RunEvent => ({ kind: "merged", url: pullUrl(1), at: 1, ...(commit === "unread" ? {} : { commit, mergedAt: MERGED_AT }) });
  assert.equal(settledPulls({ ...entry, outcome: { kind: "checked", reason: "x" } } as unknown as Entry, [merged(COMMIT)], new Map()), null, "no pull request");
  const closeUnread = new Map([[pullUrl(2), null]]);
  assert.equal(settledPulls(entry, [merged()], closeUnread), null, "the commit is unread");
  assert.equal(settledPulls(entry, [merged(COMMIT)], new Map()), null, "the close time is unread");
  assert.deepEqual(settledPulls(entry, [merged(null)], closeUnread), { merged: [{ url: pullUrl(1), commit: null, at: MERGED_AT }], closed: [{ url: pullUrl(2), at: null }] });
});
