/** module: HEY-557 -- a worker's wait on another ticket's pull request ends when one is opened or merged, with the ticket still open */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { releasedNote, waitNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import { waitStateProblems } from "../../board-view/waits/wait-state.ts";
import { releaseWait } from "../../queue/waits/queue-blocker-wait.ts";
import { startAnywayRefusal } from "../../queue/waits/start-anyway-refusal.ts";
import { releasedWaitText } from "../../worker-files/brief-sections.ts";
import { herdrName } from "../pool.ts";
import { BLOCKER, deadlock, T0, tracker, WAITER } from "./pool-ticket-wait.test.support.ts";
import type { Source } from "./pool-wait-deadline.types.ts";
import type { During, PullScenario } from "./pool-wait-ticket-pulls.types.ts";

const ONE = "https://github.com/o/r/pull/1";
const TWO = "https://github.com/o/r/pull/2";

const waitsFor = (until: string) => ({ kind: "working", reason: "step 2 needs NBF-2's first step", waitingOn: [{ ticket: BLOCKER, until }] });

test("HEY-557: a wait for a pull request to open ends on an open one, with the other ticket still In Progress, and the board's relation goes with it", async () => {
  const run = await queuedFor("opened");
  await run.passes();
  assert.equal(run.isStillWaiting(), true, "nothing is linked yet");
  assert.deepEqual(await run.blockersInTracker(), [BLOCKER]);
  assert.equal(waitNote(run.entry(WAITER), run.store.get().entries), `Waits for ${BLOCKER} to open a pull request: its worker waits on it`);
  run.holdStarts();
  run.link(ONE, "open");
  await run.passes();
  assert.deepEqual(run.released(), [[BLOCKER, "pullRequest", { url: ONE, state: "open" }]]);
  run.allowStarts();
  await run.passes();
  assert.equal(run.waiterStarts().length, 2);
  assert.ok(present(run.waiterStarts().at(-1), "a start of the waiting ticket").includes("--resume"), "it resumes its own session");
  assert.deepEqual(await run.blockersInTracker(), []);
});

test("HEY-557: a wait for a pull request to merge does not end on an open one, and ends on its merge", async () => {
  const run = await queuedFor("merged");
  run.link(ONE, "open");
  await run.passes();
  assert.equal(run.isStillWaiting(), true);
  assert.equal(waitNote(run.entry(WAITER), run.store.get().entries), `Waits for ${BLOCKER} to merge a pull request: its worker waits on it`);
  run.holdStarts();
  run.link(ONE, "merged");
  await run.passes();
  assert.deepEqual(run.released(), [[BLOCKER, "pullRequest", { url: ONE, state: "merged" }]]);
  run.allowStarts();
  await run.passes();
  assert.equal(run.waiterStarts().length, 2);
});

test("HEY-557: a pull request merged before the first read ends neither wait, and the next one does", async () => {
  for (const until of ["opened", "merged"]) assert.deepEqual(await aroundTheNextMerge(until), { isWaitingAtFirst: true, pullWaits: { [BLOCKER]: { until, mergedBefore: [ONE] } }, starts: 2 }, until);
});

/** A wait for `until` of a ticket whose first pull request had merged before it: how the run stands then, and after the next one merges. */
async function aroundTheNextMerge(until: string) {
  const run = await queuedFor(until, { linked: { [ONE]: "merged" } });
  await run.passes();
  const [isWaitingAtFirst, pullWaits] = [run.isStillWaiting(), run.entry(WAITER).stoppedForBlocker?.pullWaits];
  run.link(TWO, "merged");
  await run.passes();
  return { isWaitingAtFirst, pullWaits, starts: run.waiterStarts().length };
}

test("HEY-557: a relation a person made still blocks after the pull request the wait was for", async () => {
  const source = tracker();
  const run = await queuedFor("opened", { source, before: async () => { await present(source.link, "the tracker's link")(BLOCKER, WAITER, "blocks"); } });
  run.link(ONE, "open");
  await run.passes();
  assert.deepEqual(run.entry(WAITER).stoppedForBlocker?.keys, []);
  assert.deepEqual(await run.blockersInTracker(), [BLOCKER]);
  assert.equal(run.isStillWaiting(), true);
});

test("HEY-557: a relation the tracker will not remove is marked, and the card says which pull request event ended the wait", async () => {
  for (const [state, words] of [["open", "opened"], ["merged", "merged"]] as const) {
    assert.deepEqual(await markedAfter(state), { broken: [[BLOCKER, "pullRequest"]], note: `Not waiting on ${BLOCKER}: the pull request its worker waited for has ${words}` });
  }
});

/** The mark and the card's line after a pull request in `state` ended a wait whose relation the tracker will not remove. */
async function markedAfter(state: "open" | "merged") {
  const fake = tracker();
  const run = await queuedFor("opened", { source: { ...fake, unlink: async () => { throw new Error("Linear answered 500"); } } });
  run.holdStarts();
  run.link(ONE, state);
  await run.passes();
  const broken = run.entry(WAITER).brokenBlockers?.map(({ key, by }) => [key, by]);
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, blockers: [{ key: BLOCKER, state: "started", status: "In Progress", pulls: {} }] })) });
  return { broken, note: releasedNote(run.entry(WAITER)) };
}

test("HEY-557: a wait that ended another way while the pull requests were read is left as it ended", async () => {
  const fake = tracker();
  const during: During = {};
  const run = await queuedFor("opened", { source: { ...fake, pullStates: async (keys) => { const pulls = await present(fake.pullStates, "the fake's pullStates")(keys); during.act?.(); return pulls; } } });
  during.act = () => run.store.set(releaseWait(run.store.get(), { key: WAITER, blockers: [BLOCKER], by: "unlink", now: T0 }));
  run.holdStarts();
  run.link(ONE, "open");
  await run.passes();
  assert.deepEqual(run.released().map(([, by]) => by), ["unlink"]);
  assert.deepEqual(await run.blockersInTracker(), [BLOCKER], "the board removes nothing for a wait it did not end");
});

test("HEY-557: a tracker that cannot say which pull requests a ticket links leaves the run where it is", async () => {
  const run = await queuedFor("merged", { source: withoutKeys(tracker(), "pullStates") });
  await run.passes();
  assert.deepEqual([run.entry(WAITER).phase, run.closes().length], ["running", 0]);
  assert.match(run.entry(WAITER).working?.waitText ?? "", /could not read it: the tracker cannot say which pull requests a ticket links/);
  assert.match(waitStateProblems(run.store.get().entries).join(','), /queued it behind NBF-2, and does once the tracker says which pull requests NBF-2 links/);
});

test("HEY-557: a run let go of by a wait cycle, whose live reading could not say what had merged, counts what had merged at its first read while queued", async () => {
  const fake = tracker();
  const source = { ...fake, stateTypes: async () => { throw new Error("Linear answered 500"); } };
  const run = await queuedFor("merged", { source, linked: { [ONE]: "merged" } });
  assert.deepEqual(run.entry(WAITER).stoppedForBlocker?.pullWaits, { [BLOCKER]: { until: "merged", mergedBefore: [ONE] } });
  await run.passes();
  assert.equal(run.isStillWaiting(), true);
});

test("HEY-557: Start anyway and the resumed worker's brief both name the pull request", async () => {
  const run = await queuedFor("opened");
  const facts = { isOverlapped: false, canUnlink: false };
  assert.match(startAnywayRefusal(run.entry(WAITER), run.store.get().entries, facts), /its worker waits on NBF-2, until it opens a pull request\. /);
  const brief = releasedWaitText([{ key: BLOCKER, by: "pullRequest", at: T0, pull: { url: ONE, state: "open" } }]);
  assert.match(brief, /- NBF-2: the pull request you waited for has opened: https:\/\/github\.com\/o\/r\/pull\/1\./);
  assert.match(brief, /What you waited for from NBF-2 is there/);
  assert.doesNotMatch(brief, /Decisions|new `until`/);
  assert.match(releasedWaitText([{ key: BLOCKER, by: "pullRequest", at: T0, pull: { url: ONE, state: "merged" } }]), /has merged: /);
});

test("HEY-557: a queued wait for a pull request reads the pull requests at most once a minute", async () => {
  const fake = tracker();
  let reads = 0;
  const run = await queuedFor("merged", { source: { ...fake, pullStates: async (keys) => { reads += 1; return present(fake.pullStates, "the fake's pullStates")(keys); } } });
  await run.pass();
  const before = reads;
  await run.pool.tick();
  await run.pool.tick();
  assert.equal(reads, before, "the clock has not moved");
  await run.pass();
  assert.equal(reads, before + 1);
});

test("HEY-557: a failed read of a queued run's pull requests is asked again a minute later, not on every tick, and changes nothing", async () => {
  const fake = tracker();
  let isDown = false;
  let reads = 0;
  const run = await queuedFor("merged", { source: { ...fake, pullStates: async (keys) => { reads += 1; if (isDown) throw new Error("Linear answered 500"); return present(fake.pullStates, "the fake's pullStates")(keys); } } });
  await run.pass();
  isDown = true;
  await run.pass();
  const before = reads;
  await run.pool.tick();
  await run.pool.tick();
  assert.equal(reads, before);
  isDown = false;
  run.link(ONE, "merged");
  await run.passes();
  assert.equal(run.waiterStarts().length, 2);
});

test("HEY-557: the comment on a released wait cycle names the pull request waited for", async () => {
  const source = tracker();
  await queuedFor("opened", { source });
  assert.match(JSON.stringify(source.comments), /it resumes its own session once NBF-2 has opened a pull request/);
});

/**
 * NBF-1's worker waits for `until` of NBF-2, over the tracker `source`, with the pull requests `linked` on NBF-2 at the wait's first read and `before` run ahead of it; NBF-1's run is then queued behind NBF-2, which works and stays In Progress.
 */
async function queuedFor(until: string, { source = tracker(), linked = {}, before }: PullScenario = {}) {
  for (const [url, state] of Object.entries(linked)) present(source.linkPull, "the fake's linkPull")(BLOCKER, url, state);
  const run = await deadlock(source);
  await before?.();
  await run.write(WAITER, waitsFor(until));
  mkdirSync(join(run.root, "transcripts", "p"), { recursive: true });
  writeFileSync(join(run.root, "transcripts", "p", `session-${herdrName(WAITER)}.jsonl`), "{}\n");
  run.status.set(herdrName(BLOCKER), "working");
  await run.pass();
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, paths: [`lab:${entry.ticket.key}/`] })) });
  return { ...run, ...readingsOf(run, source) };
}

/** What the tests read of `run` and do to its tracker `source`. */
function readingsOf(run: Awaited<ReturnType<typeof deadlock>>, source: Source) {
  const waiterStarts = () => run.starts().filter((arguments_) => arguments_.includes(herdrName(WAITER)));
  const passes = async () => { for (let pass = 0; pass < 4; pass += 1) await run.pass(); };
  const link = (url: string, state: "open" | "merged" | "closed") => present(source.linkPull, "the fake's linkPull")(BLOCKER, url, state);
  const blockersInTracker = async () => {
    const listed = await present(source.blockers, "the tracker's read of blockers")([WAITER]);
    return listed.get(WAITER)?.map(({ key }) => key) ?? [];
  };
  const isStillWaiting = () => run.entry(WAITER).phase === "queued" && waiterStarts().length === 1;
  const holdStarts = () => run.store.set({ ...run.store.get(), paused: true });
  const allowStarts = () => run.store.set({ ...run.store.get(), paused: false });
  const released = () => run.entry(WAITER).stoppedForBlocker?.released?.map(({ key, by, pull }) => [key, by, pull]) ?? [];
  return { waiterStarts, passes, link, blockersInTracker, isStillWaiting, holdStarts, allowStarts, released };
}

/** NBF-1 waits for a merge and is in no wait cycle: each run has files of its own. The tracker's read of pull requests fails while `reads.isDown`. */
async function outsideACycle() {
  const fake = tracker();
  const reads = { isDown: true };
  const source = { ...fake, pullStates: async (keys: readonly string[]) => { if (reads.isDown) throw new Error("Linear answered 500"); return present(fake.pullStates, "the fake's pullStates")(keys); } };
  fake.linkPull(BLOCKER, ONE, "merged");
  const run = await deadlock(source);
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, paths: [`lab:${entry.ticket.key}/`] })) });
  return { run, reads };
}

test("HEY-557: outside a wait cycle a run is queued only once a read has said what had merged, and keeps that", async () => {
  const { run, reads } = await outsideACycle();
  await run.write(WAITER, waitsFor("merged"));
  await run.pass();
  assert.deepEqual([run.entry(WAITER).phase, run.closes().length], ["running", 0]);
  reads.isDown = false;
  await run.pass();
  await run.pass();
  assert.deepEqual([run.entry(WAITER).phase, run.entry(WAITER).stoppedForBlocker?.pullWaits], ["queued", { [BLOCKER]: { until: "merged", mergedBefore: [ONE] } }]);
});

test("HEY-557: a wait for a ticket to be done records no pull request wait", async () => {
  const run = await queuedFor("done");
  assert.equal(run.entry(WAITER).stoppedForBlocker?.pullWaits, undefined);
});

test("HEY-557: a run queued behind a pull request wait keeps the deadline its worker gave", async () => {
  const run = await deadlock(tracker());
  await run.write(WAITER, { ...waitsFor("opened"), until: new Date(T0 + 3_600_000).toISOString() });
  await run.pass();
  assert.deepEqual([run.entry(WAITER).phase, run.entry(WAITER).stoppedForBlocker?.until], ["queued", T0 + 3_600_000]);
});

/** A queued run waiting for a pull request to open, whose tracker does `during.act` as it is read. */
async function queuedReading() {
  const fake = tracker();
  const during: During = {};
  const run = await queuedFor("opened", { source: { ...fake, pullStates: async (keys) => { const pulls = await present(fake.pullStates, "the fake's pullStates")(keys); during.act?.(); return pulls; } } });
  run.holdStarts();
  return { run, during };
}

test("HEY-557: a pull request read for an earlier stop does not end a later one", async () => {
  const { run, during } = await queuedReading();
  during.act = () => run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => (entry.stoppedForBlocker === undefined ? entry : { ...entry, stoppedForBlocker: { ...entry.stoppedForBlocker, at: T0 + 1 } })) });
  run.link(ONE, "open");
  await run.pass();
  assert.deepEqual([run.released(), run.entry(WAITER).stoppedForBlocker?.keys], [[], [BLOCKER]]);
});

test("HEY-557: a run a cycle round holds back is let go of by the pull request too", async () => {
  const { run } = await queuedReading();
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => (entry.ticket.key === WAITER ? { ...withoutKeys(entry, "stoppedForBlocker"), cycleRound: { id: "c1", sentence: "", edges: [], before: entry } } : entry)) });
  run.link(ONE, "open");
  await run.pass();
  assert.deepEqual(run.entry(WAITER).cycleRound?.before.stoppedForBlocker?.released?.map(({ by }) => by), ["pullRequest"]);
});
