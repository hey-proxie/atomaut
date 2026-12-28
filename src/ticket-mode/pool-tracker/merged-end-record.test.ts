/** HEY-530: what a merged end records on the finished run, and when it starts no refresh. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { mergedEndRefreshesSettled, refreshAfterMergedEnd } from "./merged-end-refresh.ts";

const URL = "https://github.com/o/r/pull/1";

/** The number of refreshes the merged end of `run` started, and the states its pull requests then have. */
function ended(run: object) {
  const { context, states } = contextOf(run);
  let refreshes = 0;
  refreshAfterMergedEnd(context, "A-1", { urls: [URL], refresh: async () => { refreshes += 1; } });
  return { refreshes, states: states() };
}

/** A context that holds the one `run`, and what it holds now. */
function contextOf(run: object) {
  let queue = { entries: [{ ticket: { key: "A-1" }, ...run }] } as unknown as Queue;
  const context = { now: () => 5, store: { get: () => queue, set: (next: Queue) => { queue = next; } } } as unknown as PoolContext;
  return { context, states: () => queue.entries[0].pullStates };
}

/** Ends a run on its merged pull request, with a refresh that ends only at `end`. */
function heldRefresh() {
  const held = Promise.withResolvers<void>();
  refreshAfterMergedEnd(contextOf({ phase: "finished" }).context, "A-1", { urls: [URL], refresh: () => held.promise });
  return { end: () => held.resolve() };
}

test("HEY-530: a finished run has its merged pull request recorded and one refresh started", () => {
  assert.deepEqual(ended({ phase: "finished" }), { refreshes: 1, states: { [URL]: "merged" } });
});

test("HEY-530: no refresh for a run that is not finished, or whose merge is recorded already", () => {
  assert.equal(ended({ phase: "queued" }).refreshes, 0);
  assert.equal(ended({ phase: "finished", pullStates: { [URL]: "merged" } }).refreshes, 0);
});

test("settling the refreshes of merged ends also waits for one begun while it waits", async () => {
  const first = heldRefresh();
  let isSettled = false;
  const settled = (async () => { await mergedEndRefreshesSettled(); isSettled = true; })();
  const second = heldRefresh();
  first.end();
  await delay(0);
  const isSettledEarly = isSettled;
  second.end();
  await settled;
  assert.equal(isSettledEarly, false);
});

/** Longer than a fixture takes to remove its folder once a test's body has ended. */
const AFTER_THE_BODY_MS = 200;

/** The folder of the test below, once the refresh it left under way has written there. */
const late = Promise.withResolvers<string>();

test("a refresh a test leaves under way writes to the test's folder after its body has ended", () => {
  const { root, settings } = poolFixture();
  let isAsked = false;
  const refresh = async () => {
    isAsked = true;
    await delay(AFTER_THE_BODY_MS);
    mkdirSync(settings.stateDir, { recursive: true });
    late.resolve(root);
  };
  refreshAfterMergedEnd(contextOf({ phase: "finished" }).context, "A-1", { urls: [URL], refresh });
  assert.equal(isAsked, true);
});

test("the fixture removes a test's folder only once the refreshes of its merged ends have ended", async () => {
  const root = await late.promise;
  const isLeft = existsSync(root);
  rmSync(root, { recursive: true, force: true });
  assert.equal(isLeft, false, `the refresh wrote ${root} again after it was removed`);
});
