/** module: HEY-557 -- the `until` a worker wrote ends its wait on a ticket, and takes the relation the board made with it */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { releasedNote, waitNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import { herdrName } from "../pool.ts";
import { BLOCKER, deadlock, T0, tracker, WAITER, WAITS_ON_BLOCKER } from "./pool-ticket-wait.test.support.ts";
import type { Deadlock, PersonRelation, Scenario, Source } from "./pool-wait-deadline.types.ts";

/** Ten minutes after the runs start, so a few passes come before it. */
const UNTIL = T0 + 600_000;
const WAITS_UNTIL = { ...WAITS_ON_BLOCKER, until: new Date(UNTIL).toISOString() };

/**
 * Over the tracker `source`, NBF-1's worker declares `outcome` and its run is queued behind NBF-2, which then works and stays In Progress.
 * `before` runs once NBF-1 is running, ahead of the wait.
 */
async function queuedBehind({ source = tracker(), outcome = WAITS_UNTIL, before }: Scenario = {}) {
  const run = await deadlock(source);
  await before?.(run);
  await run.write(WAITER, outcome);
  mkdirSync(join(run.root, "transcripts", "p"), { recursive: true });
  writeFileSync(join(run.root, "transcripts", "p", `session-${herdrName(WAITER)}.jsonl`), "{}\n");
  run.status.set(herdrName(BLOCKER), "working");
  await run.pass();
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, paths: [`lab:${entry.ticket.key}/`] })) });
  return { ...run, ...readingsOf(run, source) };
}

/** What the tests read of `run` and of its tracker `source`. */
function readingsOf(run: Deadlock, source: Source) {
  const waiterStarts = () => run.starts().filter((arguments_) => arguments_.includes(herdrName(WAITER)));
  const passDeadline = async () => { for (let pass = 0; pass < 10; pass += 1) await run.pass(); };
  const blockersInTracker = async () => {
    const listed = await present(source.blockers, "the tracker's read of blockers")([WAITER]);
    return listed.get(WAITER)?.map(({ key }) => key) ?? [];
  };
  return { source, waiterStarts, passDeadline, blockersInTracker };
}

/** A person relates NBF-2 to NBF-1 in the tracker `source`, and, with `isRead`, the board's last read of NBF-1's blockers lists it. */
const personRelates = (source: Source, { isRead }: PersonRelation) => async (run: Deadlock): Promise<void> => {
  await present(source.link, "the tracker's link")(BLOCKER, WAITER, "blocks");
  if (!isRead) return;
  const read = [{ key: BLOCKER, state: "started", status: "In Progress", pulls: {} }];
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => (entry.ticket.key === WAITER ? { ...entry, blockers: read } : entry)) });
};

test("HEY-557: a wait whose deadline has passed starts the run at the next look, with the other ticket still In Progress, and the board's relation goes with it", async () => {
  const run = await queuedBehind();
  assert.equal(run.entry(WAITER).stoppedForBlocker?.until, UNTIL, "the queued record keeps the deadline");
  assert.deepEqual(await run.blockersInTracker(), [BLOCKER], "the tracker records the wait meanwhile");
  while (T0 + run.clock() + 60_000 < UNTIL) await run.pass();
  assert.deepEqual([run.entry(WAITER).phase, run.waiterStarts().length], ["queued", 1], "one pass before the deadline it still waits");
  await run.pass();
  await run.pass();
  assert.equal(run.waiterStarts().length, 2);
  assert.ok(present(run.waiterStarts().at(-1), "a start of the waiting ticket").includes("--resume"), "it resumes its own session");
  assert.equal(run.entry(WAITER).brokenBlockers, undefined, "a relation that was removed needs no mark");
  assert.deepEqual(await run.blockersInTracker(), []);
});

test("HEY-557: a relation a person made before the wait, in the last read, still blocks after the deadline", async () => {
  const source = tracker();
  const run = await queuedBehind({ source, before: personRelates(source, { isRead: true }) });
  await run.passDeadline();
  assert.deepEqual([run.entry(WAITER).phase, run.entry(WAITER).stoppedForBlocker?.keys], ["queued", []]);
  assert.deepEqual(await run.blockersInTracker(), [BLOCKER]);
  assert.equal(run.statusOf(WAITER), "blocked");
});

test("HEY-557: a relation a person made that the board had not read yet is not taken for the board's own", async () => {
  const source = tracker();
  const run = await queuedBehind({ source, before: personRelates(source, { isRead: false }) });
  assert.deepEqual(run.entry(WAITER).stoppedForBlocker?.recorded, []);
  await run.passDeadline();
  assert.deepEqual(await run.blockersInTracker(), [BLOCKER]);
  assert.deepEqual([run.entry(WAITER).phase, run.statusOf(WAITER)], ["queued", "blocked"]);
});

test("HEY-557: a tracker that refuses the removal does not keep the run waiting, and the card says why its relation holds nothing", async () => {
  const fake = tracker();
  const run = await queuedBehind({ source: { ...fake, unlink: async () => { throw new Error("Linear answered 500"); } } });
  await run.passDeadline();
  assert.equal(run.waiterStarts().length, 2);
  assert.deepEqual(await run.blockersInTracker(), [BLOCKER]);
});

test("HEY-557: a tracker with no unlink does not keep the run waiting either", async () => {
  const run = await queuedBehind({ source: withoutKeys(tracker(), "unlink") });
  await run.passDeadline();
  assert.equal(run.waiterStarts().length, 2);
});

test("HEY-557: the mark left by a failed removal reads as the deadline on the card", async () => {
  const fake = tracker();
  const run = await queuedBehind({ source: { ...fake, unlink: async () => { throw new Error("Linear answered 500"); } } });
  run.store.set({ ...run.store.get(), paused: true });
  await run.passDeadline();
  assert.deepEqual(run.entry(WAITER).brokenBlockers?.map(({ key, by }) => [key, by]), [[BLOCKER, "deadline"]]);
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, blockers: [{ key: BLOCKER, state: "started", status: "In Progress", pulls: {} }] })) });
  assert.equal(releasedNote(run.entry(WAITER)), `Not waiting on ${BLOCKER}: the deadline its worker gave has passed`);
  assert.equal(waitNote(run.entry(WAITER), run.store.get().entries), null);
});

test("HEY-557: a workspace that closes only on the second try still leaves the relation recorded as the board's", async () => {
  const run = await deadlock(tracker());
  run.herdr.closing.refusal = "the pane is busy";
  await run.write(WAITER, WAITS_UNTIL);
  run.herdr.closing.refusal = null;
  await run.pass();
  assert.deepEqual(run.entry(WAITER).stoppedForBlocker?.recorded, [BLOCKER]);
});

test("HEY-557: a wait with no until is not ended by time", async () => {
  const run = await queuedBehind({ outcome: WAITS_ON_BLOCKER });
  assert.equal(run.entry(WAITER).stoppedForBlocker?.until, undefined);
  for (let pass = 0; pass < 200; pass += 1) await run.pass();
  assert.deepEqual([run.entry(WAITER).phase, run.waiterStarts().length], ["queued", 1], "not even after the 3 hours a live wait is given");
});

test("HEY-557: a live run whose until has passed is not queued behind the ticket", async () => {
  const run = await deadlock(tracker());
  await run.write(WAITER, { ...WAITS_ON_BLOCKER, until: new Date(T0).toISOString() });
  await run.pass();
  await run.pass();
  assert.deepEqual([run.entry(WAITER).phase, run.closes().length], ["running", 0]);
});

test("HEY-557: a link that throws after it wrote leaves the relation the board's, and the deadline removes it", async () => {
  const fake = tracker();
  const run = await queuedBehind({ source: { ...fake, link: async (...arguments_) => { await present(fake.link, "the fake tracker's link")(...arguments_); throw new Error("timed out"); } } });
  assert.deepEqual(run.entry(WAITER).stoppedForBlocker?.recorded, [BLOCKER]);
  await run.passDeadline();
  assert.deepEqual(await run.blockersInTracker(), []);
});

test("HEY-557: a link that throws claims nothing that a person had made", async () => {
  const fake = tracker();
  const source = { ...fake, link: async () => { throw new Error("Linear answered 500"); } };
  const run = await queuedBehind({ source, before: async () => { await present(fake.link, "the fake tracker's link")(BLOCKER, WAITER, "blocks"); } });
  assert.deepEqual(run.entry(WAITER).stoppedForBlocker?.recorded, []);
});

test("HEY-557: a link that throws while the blockers cannot be read claims nothing", async () => {
  const fake = tracker();
  const source = { ...fake, link: async () => { throw new Error("Linear answered 500"); } };
  const run = await queuedBehind({ source, before: async () => { source.blockers = async () => { throw new Error("Linear answered 500"); }; } });
  assert.deepEqual(run.entry(WAITER).stoppedForBlocker?.recorded, []);
});

test("HEY-557: a tracker with no link records the wait with addBlockers, and the deadline removes it", async () => {
  const run = await queuedBehind({ source: withoutKeys(tracker(), "link") });
  assert.deepEqual([run.entry(WAITER).stoppedForBlocker?.recorded, await run.blockersInTracker()], [[BLOCKER], [BLOCKER]]);
  await run.passDeadline();
  assert.deepEqual(await run.blockersInTracker(), []);
});

test("HEY-557: a tracker with no link that refuses addBlockers leaves nothing claimed as the board's", async () => {
  const source = { ...withoutKeys(tracker(), "link"), addBlockers: async () => { throw new Error("Linear answered 500"); } };
  const run = await queuedBehind({ source });
  assert.deepEqual(run.entry(WAITER).stoppedForBlocker?.recorded, []);
});

