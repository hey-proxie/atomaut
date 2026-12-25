/** no-token: gh -- herdr, git, the tracker, the code host and the clock are fakes; nothing is spawned */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName, type QueueStore } from "../pool/pool.ts";
import { createSettledPool } from "../pool-settle/pool-settled-fixture.ts";
import { markWriterRunning, markWriterStarting, queueWriter } from "./queue.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { ticketOf, withFields } from "./queue-fixture.ts";
import { settleQueue } from "./settle.ts";
import type { WatchedStore } from "./quiet-pass.types.ts";

const MINUTE = 60_000;
const START = 100 * MINUTE;
const REPO = "nobiloon/nbl-ui-netbox";

/** A pool over fakes that answer the same each time, and one round of all its looks, a minute after the one before. */
async function busyPool() {
  const clock = { now: START };
  const tracker = createFakeTracker(["NBF-1", "NBF-2", "NBF-3"].map(ticketOf));
  const codeHost = createFakeCodeHost();
  const { url } = codeHost.seedPull(REPO, 2, { head: "h2" });
  tracker.linkPull("NBF-2", url, "open");
  await tracker.addBlockers?.("NBF-3", ["NBF-2"]);
  const fixture = poolFixture({ keys: ["NBF-1", "NBF-2", "NBF-3"], max: 5, source: tracker, now: () => clock.now });
  fixture.store.set(withOneOfEach(fixture.store.get(), url));
  for (const run of ["NBF-1", "writer-w8", "publish-p9"]) fixture.status.set(herdrName(run), "working");
  const { store, unchanged } = watched(fixture.store);
  const pool = createSettledPool(store, fixture.deps({ codeHost, git: async () => "" }));
  const look = async (): Promise<void> => {
    clock.now += MINUTE;
    await pool.tick();
    await pool.refreshTracker();
    await pool.watchFeedback();
    await pool.keptWatchDone();
    await pool.releaseReviewers();
    await pool.retargetStacked();
    await pool.rebaseStacked();
    await pool.reviewNewHeads();
    await pool.startGreenReviewers();
    await pool.keepRunsCapped();
  };
  return { store, unchanged, look };
}

/** `store`, with the stack of each `set` that was handed a queue saying what it already held. */
function watched(store: QueueStore): WatchedStore {
  const unchanged: string[] = [];
  const set = (next: Queue): void => {
    if (settleQueue(store.get(), next) === store.get()) unchanged.push(String(new Error("a set that changed nothing").stack));
    store.set(next);
  };
  return { store: { get: store.get, set }, unchanged };
}

/** The queue `held` with one of each run the board looks at again and again: NBF-1 working, NBF-2 finished with the pull request `url` open, NBF-3 queued behind NBF-2, and a new-ticket run and a publish run that work. */
function withOneOfEach(held: Queue, url: string): Queue {
  const asked = queueWriter(held, { id: "w8", request: "a request", mode: "quick", placement: "auto", form: {}, model: "opus", effort: "high" }, START);
  const writing = markWriterRunning(markWriterStarting(asked, "w8", START), "w8", { workspace: "w8", pane: "w8:p1" });
  const working = withFields(writing, "NBF-1", { phase: "running", startedAt: START, workspace: "w1", pane: "w1:p1", session: "s1" });
  const finished = withFields(working, "NBF-2", { phase: "finished", startedAt: START, finishedAt: START, repos: ["nbl-ui-netbox"], outcome: { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } });
  return { ...finished, publish: { id: "p9", keys: ["NBF-2"], prs: [{ repo: "nbl-ui-netbox", url }], phase: "running", queuedAt: START, startedAt: START, workspace: "w9", pane: "w9:p1" } };
}

test("HEY-274: looks that read the same as the ones before hand the store no unchanged queue", async () => {
  const { store, unchanged, look } = await busyPool();
  await look();
  const { entries, publish, writers } = store.get();
  const [working, finished, queued] = entries;
  assert.deepEqual([working.phase, finished.pullStates !== undefined, queued.blockers?.length, publish?.seenWorking, writers?.[0].seenWorking], ["running", true, 1, true, true], "each run was looked at");
  unchanged.length = 0;
  await look();
  await look();
  assert.deepEqual(unchanged, [], unchanged.join("\n\n"));
});
