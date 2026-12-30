/**
 * HEY-171: a merged pull request is recorded in its run, whatever the tracker links. A finished `ready-pr` run whose tracker still reads its pull request open gets the merge from the code host, with its commit and time on the run log's
 * `merged` event; a `merged` event with no commit is amended once; and the code host is asked sparingly.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { logEvent } from "../queue/run-log.ts";
import { writtenForm } from "../queue-store/written-form.ts";
import { board, COMMIT, mergedEvents, MINUTE, pullUrl, REPOSITORY, T0 } from "./fixture.ts";
import type { HostWithOptionalRead } from "./record.types.ts";
import { syncPullMerges } from "./sweep.ts";
import { OPEN_READ_MS } from "./sweep/host-reads.ts";
import { MAX_READS } from "./sweep/pass.ts";

const MERGED_AT = "2026-12-17T11:42:10Z";
/** The merged `events`, as the queue file and the board's answers hold them. */
const written = (events: unknown): Record<string, unknown>[] => JSON.parse(JSON.stringify(events, writtenForm)) as Record<string, unknown>[];
const asked = (made: ReturnType<typeof board>): string[] => made.codeHost.calls.filter((call) => call.startsWith("readPullMerge") || call.startsWith("readPullState"));

test("HEY-171: a finished ready-pr run whose tracker reads its pull request open, and the host reads merged, ends merged with one merged event naming the commit and the time", async () => {
  const made = board([{ key: "A-1", pulls: [121] }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "merged", ended: { mergedAt: MERGED_AT, mergeCommit: COMMIT } });
  await syncPullMerges(made.ctx);
  assert.equal(made.store.get().entries[0].pullStates?.[pullUrl(121)], "merged");
  assert.deepEqual(mergedEvents(made.store, "A-1").map(({ at: _at, ...event }) => event), [{ kind: "merged", url: pullUrl(121), commit: COMMIT, mergedAt: MERGED_AT }]);
  await syncPullMerges(made.ctx);
  assert.equal(mergedEvents(made.store, "A-1").length, 1, "a second pass logs it no more");
});

test("HEY-171: a pull request the host reads open is left open, and one it reads closed is recorded closed with no merged event", async () => {
  const made = board([{ key: "A-1", pulls: [121, 122] }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "open" });
  made.codeHost.seedPull(REPOSITORY, 122, { state: "closed", ended: { closedAt: "2026-12-17T12:00:00Z" } });
  await syncPullMerges(made.ctx);
  assert.deepEqual([made.store.get().entries[0].pullStates?.[pullUrl(121)], made.store.get().entries[0].pullStates?.[pullUrl(122)], mergedEvents(made.store, "A-1")], ["open", "closed", []]);
});

test("HEY-171: the host is not asked about a run finished less than ten minutes ago, and a pull request is asked about at most every ten minutes", async () => {
  const made = board([{ key: "A-1", pulls: [121], finishedAt: T0 - 5 * MINUTE }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "open" });
  await syncPullMerges(made.ctx);
  assert.deepEqual(asked(made), [], "finished five minutes ago");
  made.clock.now = T0 + 6 * MINUTE;
  await syncPullMerges(made.ctx);
  assert.equal(asked(made).length, 1, "finished eleven minutes ago");
  made.clock.now += 5 * MINUTE;
  await syncPullMerges(made.ctx);
  assert.equal(asked(made).length, 1, "asked five minutes ago");
  made.clock.now += OPEN_READ_MS;
  await syncPullMerges(made.ctx);
  assert.equal(asked(made).length, 2, "asked ten minutes ago");
});

test("HEY-171: a state the tracker already reads as merged stands: the host is not asked whether it merged", async () => {
  const made = board([{ key: "A-1", pulls: [121], states: { 121: "merged" } }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "open" });
  await syncPullMerges(made.ctx);
  assert.equal(made.store.get().entries[0].pullStates?.[pullUrl(121)], "merged");
  assert.deepEqual(asked(made), []);
});

test("HEY-171: every kind of finished run is read, a needs-human run holding a pull request included, and a run that is not finished is left alone", async () => {
  const made = board([{ key: "A-1", pulls: [121], kind: "needs-human" }, { key: "A-2", pulls: [122] }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "merged" });
  made.codeHost.seedPull(REPOSITORY, 122, { state: "merged" });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => (entry.ticket.key === "A-2" ? { ...entry, phase: "running" as const } : entry)) });
  await syncPullMerges(made.ctx);
  assert.deepEqual([mergedEvents(made.store, "A-1").length, mergedEvents(made.store, "A-2").length, asked(made).length], [1, 0, 1]);
});

test("HEY-171: a merged event with no commit is amended once from one read of the host, in place", async () => {
  const made = board([{ key: "A-1", pulls: [121], states: { 121: "merged" } }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "merged", ended: { mergedAt: MERGED_AT, mergeCommit: COMMIT } });
  made.store.set(logEvent(made.store.get(), "A-1", { at: T0 - 20 * MINUTE, body: { kind: "merged", url: pullUrl(121) } }));
  await syncPullMerges(made.ctx);
  await syncPullMerges(made.ctx);
  assert.deepEqual(mergedEvents(made.store, "A-1"), [{ kind: "merged", url: pullUrl(121), at: T0 - 20 * MINUTE, commit: COMMIT, mergedAt: MERGED_AT }], "the event's own time stays, and nothing is added");
  assert.equal(asked(made).length, 1, "asked once");
});

test("HEY-171: a read that fails is tried again after ten minutes, and one that answers no commit records null and is not asked again", async () => {
  const made = board([{ key: "A-1", pulls: [121], states: { 121: "merged" } }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "merged", ended: { mergedAt: MERGED_AT } });
  made.store.set(logEvent(made.store.get(), "A-1", { at: T0 - 20 * MINUTE, body: { kind: "merged", url: pullUrl(121) } }));
  const real = made.codeHost.readPullMerge.bind(made.codeHost);
  let isFailing = true;
  made.codeHost.readPullMerge = async (url) => (isFailing ? null : real(url));
  await syncPullMerges(made.ctx);
  assert.equal(mergedEvents(made.store, "A-1")[0].commit, undefined, "a failed read leaves the event as it was");
  await syncPullMerges(made.ctx);
  assert.equal(made.codeHost.calls.length, 0, "a read that failed is not asked again within ten minutes, so it cannot take the budget of the pass from the pull requests behind it");
  isFailing = false;
  made.clock.now += OPEN_READ_MS;
  await syncPullMerges(made.ctx);
  const [recorded] = written(mergedEvents(made.store, "A-1"));
  assert.deepEqual([recorded.commit, recorded.mergedAt], [null, MERGED_AT]);
  const before = made.codeHost.calls.length;
  await syncPullMerges(made.ctx);
  assert.equal(made.codeHost.calls.length, before, "a null commit is a read answered");
});

test("HEY-171: a host without readPullMerge is asked readPullState for an open pull request, and records null for the commit and the time", async () => {
  const made = board([{ key: "A-1", pulls: [121] }]);
  made.codeHost.seedPull(REPOSITORY, 121, { state: "merged", ended: { mergedAt: MERGED_AT, mergeCommit: COMMIT } });
  (made.codeHost as HostWithOptionalRead).readPullMerge = undefined;
  await syncPullMerges(made.ctx);
  assert.deepEqual(written(mergedEvents(made.store, "A-1")).map(({ at: _at, ...event }) => event), [{ kind: "merged", url: pullUrl(121), commit: null, mergedAt: null }]);
  assert.deepEqual(asked(made), [`readPullState ${pullUrl(121)}`]);
});

test("HEY-171: one pass reads the host at most MAX_READS times, so the refresh after an upgrade, which finds every old merged event without a commit, reads them over several refreshes", async () => {
  const numbers = Array.from({ length: MAX_READS + 5 }, (_, at) => 200 + at);
  const made = board(numbers.map((number) => ({ key: `A-${number}`, pulls: [number], states: { [number]: "merged" as const } })));
  for (const number of numbers) {
    made.codeHost.seedPull(REPOSITORY, number, { state: "merged", ended: { mergeCommit: COMMIT } });
    made.store.set(logEvent(made.store.get(), `A-${number}`, { at: T0 - 20 * MINUTE, body: { kind: "merged", url: pullUrl(number) } }));
  }
  await syncPullMerges(made.ctx);
  assert.equal(asked(made).length, MAX_READS);
  await syncPullMerges(made.ctx);
  assert.equal(asked(made).length, numbers.length);
});
