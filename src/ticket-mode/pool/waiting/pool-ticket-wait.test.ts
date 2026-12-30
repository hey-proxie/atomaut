import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { releaseWait } from "../../queue/waits/queue-blocker-wait.ts";
import { herdrName } from "../pool.ts";
import { BLOCKER, deadlock, T0, tracker, WAITER, WAITS_ON_BLOCKER } from "./pool-ticket-wait.test.support.ts";

const DECISION = "\n\n## Decisions (Daniel, 2026-12-21)\n\n* **Decision:** the wait is over: NBF-2's lease ended, go on\n";

test("HEY-248: unlink clears the wait: the relation removed through the board lets the run start although the ticket is not done, and it resumes its own session", async () => {
  const run = await waitingRun();
  await run.pass();
  assert.equal(run.statusOf(WAITER), "blocked");
  assert.equal(run.starts().filter((arguments_) => arguments_.includes(herdrName(WAITER))).length, 1);
  await run.source.unlink(BLOCKER, WAITER, "blocks");
  run.store.set(releaseWait(run.store.get(), { key: WAITER, blockers: [BLOCKER], by: "unlink", now: T0 }));
  await run.pass();
  await run.pass();
  const started = run.starts().filter((arguments_) => arguments_.includes(herdrName(WAITER)));
  assert.equal(started.length, 2);
  assert.ok(present(started.at(-1), "the last start of the waiting worker").includes("--resume") && present(started.at(-1), "the last start of the waiting worker").includes(`session-${herdrName(WAITER)}`), "the round resumes the worker's own session");
  assert.equal(run.entry(WAITER).plan, undefined, "it is not planned again");
});

test("HEY-248: a relation removed in the tracker itself, after a read listed it, lets the run start too", async () => {
  const run = await waitingRun();
  await run.pool.refreshTracker();
  await run.pass();
  assert.deepEqual(run.entry(WAITER).stoppedForBlocker?.listed, [BLOCKER], "a read after the stop listed the relation");
  await run.source.unlink(BLOCKER, WAITER, "blocks");
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => (entry.ticket.key === WAITER ? { ...entry, blockersReadAt: 0 } : entry)) });
  await run.pass();
  await run.pass();
  await run.pass();
  assert.equal(run.starts().filter((arguments_) => arguments_.includes(herdrName(WAITER))).length, 2);
});

test("HEY-248: a decision added after the wait was declared starts the run although the tracker still lists the relation the board made, and the run resumes its session", async () => {
  const run = await waitingRun();
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, plannedAgainst: { hash: "stamped", description: "The description of NBF-1.", files: [], named: [], updatedAt: null } })) });
  await run.source.updateTicketText(WAITER, { description: `${present(run.source.ticketOf(WAITER), "the ticket of the waiting worker").description}${DECISION}` });
  await run.pool.refreshTracker();
  assert.equal(run.entry(WAITER).ticketChange, undefined, "a run that resumes its own session is not marked as having a stale plan");
  await run.pass();
  await run.pass();
  const listed = await run.source.blockers([WAITER]);
  assert.deepEqual(listed.get(WAITER)?.map(({ key }) => key), [BLOCKER], "the tracker still lists the relation");
  const started = run.starts().filter((arguments_) => arguments_.includes(herdrName(WAITER)));
  assert.equal(started.length, 2);
  assert.ok(present(started.at(-1), "the last start of the waiting worker").includes("--resume"), "the next start reads the decision in its own session");
  assert.equal(run.entry(WAITER).plan, undefined, "it is not planned again");
});

test("HEY-248: a decision the worker had already been given releases nothing", async () => {
  const source = tracker();
  const run = await deadlock(source);
  await source.updateTicketText(WAITER, { description: `${present(source.ticketOf(WAITER), "the ticket of the waiting worker").description}${DECISION}` });
  await run.pool.refreshTracker();
  await run.pass();
  assert.match(run.entry(WAITER).briefedAgainst?.description ?? "", /the wait is over/, "the live worker was told of the decision as it was added");
  await run.write(WAITER, WAITS_ON_BLOCKER);
  await run.pass();
  run.status.set(herdrName(BLOCKER), "working");
  await run.pool.refreshTracker();
  await run.pass();
  await run.pass();
  assert.deepEqual([run.entry(WAITER).phase, run.entry(WAITER).stoppedForBlocker?.keys, run.statusOf(WAITER)], ["queued", [BLOCKER], "blocked"]);
});

async function waitingRun() {
  const source = tracker();
  const run = await deadlock(source);
  await run.write(WAITER, WAITS_ON_BLOCKER);
  await run.pass();
  mkdirSync(join(run.root, "transcripts", "p"), { recursive: true });
  writeFileSync(join(run.root, "transcripts", "p", `session-${herdrName(WAITER)}.jsonl`), "{}\n");
  run.status.set(herdrName(BLOCKER), "working");
  await run.pass();
  assert.deepEqual(run.entry(WAITER).stoppedForBlocker?.recorded, [BLOCKER], "the relation the board recorded is its own");
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, paths: [`lab:${entry.ticket.key}/`] })) });
  return { ...run, source };
}

test("A11-272: the deadlock reproduced: NBF-2 is held behind NBF-1's files, and once NBF-1's worker declares it waits on NBF-2, NBF-2 is held no longer and starts", async () => {
  const run = await deadlock(tracker());
  assert.deepEqual([run.entry(WAITER).phase, run.statusOf(BLOCKER)], ["running", "blocked"], "an ordinary overlap: NBF-1 holds the files");
  await run.write(WAITER, WAITS_ON_BLOCKER);
  assert.equal(run.entry(WAITER).phase, "queued", "the two wait on each other, so the run lets go on the tick, without waiting for the wait's first reading (pool-wait-cycles.test.ts)");
  assert.ok(["starting", "running"].includes(run.entry(BLOCKER).phase), "a run never holds its files against the ticket it waits on");
});

test("A11-272: a run that waits on a ticket not done gives up its slot and its files: the tracker records the blocker, its workspace closes, it is queued behind it, and the ticket starts", async () => {
  const source = tracker();
  const run = await deadlock(source);
  await run.write(WAITER, WAITS_ON_BLOCKER);
  await run.pass();
  const listed = await source.blockers([WAITER]);
  assert.deepEqual(listed.get(WAITER)?.map(({ key }) => key), [BLOCKER], "the tracker records NBF-2 as blocking NBF-1");
  const waiter = run.entry(WAITER);
  assert.equal(waiter.phase, "queued");
  assert.equal(waiter.workspace, undefined);
  assert.equal(run.closes().length, 1, "its workspace was closed");
  assert.deepEqual(waiter.stoppedForBlocker, { at: T0 + 60_000, keys: [BLOCKER], others: [], recorded: [BLOCKER], listed: [BLOCKER] });
  assert.equal(waiter.session, `session-${herdrName(WAITER)}`, "the Claude session its agent had is kept");
  assert.equal(run.statusOf(WAITER), "blocked");
  assert.ok(["starting", "running"].includes(run.entry(BLOCKER).phase), "NBF-2 starts on the files NBF-1 held");
  assert.equal(run.starts().filter((arguments_) => arguments_.includes(herdrName(BLOCKER))).length, 1);
});

test("A11-272: when the ticket it waited on is done, the stopped run starts again and resumes its own session", async () => {
  const run = await deadlock(tracker());
  await run.write(WAITER, WAITS_ON_BLOCKER);
  await run.pass();
  mkdirSync(join(run.root, "transcripts", "p"), { recursive: true });
  writeFileSync(join(run.root, "transcripts", "p", `session-${herdrName(WAITER)}.jsonl`), "{}\n");
  run.status.set(herdrName(BLOCKER), "working");
  await run.pass();
  await run.pass();
  assert.equal(run.entry(WAITER).phase, "queued", "still held while NBF-2 works");
  await run.write(BLOCKER, { kind: "done", reason: "built it", evidence: ["the test passes"] });
  await run.pass();
  assert.equal(run.starts().filter((arguments_) => arguments_.includes(herdrName(WAITER))).length, 1, "not before the tracker's sweep reads NBF-2 completed");
  await run.pool.refreshTracker();
  await run.pass();
  const resumed = present(run.starts().findLast((arguments_) => arguments_.includes(herdrName(WAITER))), "the last start of the waiting worker");
  assert.ok(resumed.includes("--resume") && resumed.includes(`session-${herdrName(WAITER)}`), "the round resumes the stopped run's own session");
  assert.ok(["starting", "running"].includes(run.entry(WAITER).phase));
  assert.equal(run.entry(WAITER).stoppedForBlocker, undefined);
});

test("A11-272: a tracker that cannot record a blocker still holds the stopped run until the ticket it waits on is completed", async () => {
  const fake = createFakeTracker([fakeTicket(WAITER), fakeTicket("NBF-9")]);
  const source = withoutKeys(fake, "addBlockers", "link");
  const run = await deadlock(source, [WAITER]);
  await run.write(WAITER, { ...WAITS_ON_BLOCKER, waitingOn: [{ ticket: "NBF-9", until: "done" }] });
  await run.pass();
  assert.equal(run.entry(WAITER).phase, "queued");
  await run.pass();
  await run.pass();
  assert.equal(run.statusOf(WAITER), "blocked", "nothing lists NBF-9 as its blocker, and the stop's own record holds it");
  assert.equal(run.starts().filter((arguments_) => arguments_.includes(herdrName(WAITER))).length, 1);
  fake.completeAs("NBF-9", "person");
  await run.pass();
  await run.pass();
  assert.equal(run.starts().filter((arguments_) => arguments_.includes(herdrName(WAITER))).length, 2, "it starts once NBF-9 is completed");
});

test("A11-272: a workspace herdr will not close is left running, nothing is queued beside it, and the next tick tries again", async () => {
  const run = await deadlock(tracker());
  run.herdr.closing.refusal = "the pane is busy";
  await run.write(WAITER, WAITS_ON_BLOCKER);
  assert.deepEqual([run.entry(WAITER).phase, run.entry(WAITER).workspace, run.entry(WAITER).stoppedForBlocker], ["running", "w1", undefined]);
  run.herdr.closing.refusal = null;
  await run.pass();
  assert.equal(run.entry(WAITER).phase, "queued");
});

test("A11-272: a ticket wait whose ticket is already done is an ordinary declared wait: the run is not stopped, and the worker is woken for it", async () => {
  const source = tracker();
  source.completeAs(BLOCKER, "person");
  const run = await deadlock(source, [WAITER]);
  await run.write(WAITER, WAITS_ON_BLOCKER);
  await run.pass();
  await run.pass();
  assert.equal(run.entry(WAITER).phase, "running");
  assert.equal(run.entry(WAITER).working?.woke?.why, "finished");
  assert.equal(run.closes().length, 0);
});
