// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the pool over the fake code host
/** The pass over the pull requests no ticket holds (HEY-31), past the ticket's own scenarios, which `pool-base-merge.test.ts` holds. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { fakePullUrl } from "../../plugins/fakes/code-host.ts";
import { nextStepQueued } from "../pull-reading/kept-pulls-fixture.ts";
import { recordOpenedPull } from "../pull-reading/opened-record.ts";
import { BEHIND_LINE, KEY, linesOf, LONE, LONE_REPOSITORY, loneWorld, NOW, queuedWithNoPull } from "./pool-base-merge-unheld-fixture.ts";
import { sweepUnheldPulls } from "./pool-base-merge-unheld.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { wokenPassFinished } from "../pool-settle/pool-settled-fixture.ts";
import { find } from "../queue/queue-entries-and-outcomes.ts";
import { markRunning, markStarting } from "../queue/queue-transitions.ts";
import { logged } from "../stacked-pulls/stack-sweep-fixture.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";

const TEN_MINUTES = 10 * 60_000;

const unnamed = () => Promise.reject(new Error("the host names no primary\n  at load"));

test("HEY-31: a conflict the host merges is said as the merge", async () => {
  const { sweep, asked } = await loneWorld({ pull: { conflicting: true } });
  assert.deepEqual([await sweep(), asked()], [["a11ign/auth-capture-check #1 conflicts with main: merging main in"], 1]);
});

test("HEY-31: an update the host accepted and never made is asked again after ten minutes, with no second line", async () => {
  const { sweep, asked, clock } = await loneWorld();
  await sweep();
  clock.at += TEN_MINUTES - 1;
  await sweep();
  assert.equal(asked(), 1, "within the grace nothing is asked again");
  clock.at += 1;
  assert.deepEqual([await sweep(), asked()], [[], 2]);
});

test("HEY-31: a real conflict is not asked again, however long it stands", async () => {
  const { sweep, host, asked, clock } = await loneWorld({ pull: { conflicting: true } });
  host.branchUpdates.answers.set(LONE, { kind: "conflict" });
  await sweep();
  clock.at += 6 * TEN_MINUTES;
  assert.deepEqual([await sweep(), asked()], [[], 1]);
});

test("HEY-31: a refused update is asked again on each sweep, and its reason said once", async () => {
  const { sweep, host, asked } = await loneWorld();
  host.branchUpdates.answers.set(LONE, { kind: "refused", reason: "Head branch was modified." });
  assert.deepEqual(await sweep(), ["a11ign/auth-capture-check #1 could not be brought up to date with main (Head branch was modified.); the next watch asks again"]);
  assert.deepEqual([await sweep(), asked()], [[], 2]);
  host.branchUpdates.answers.delete(LONE);
  assert.deepEqual(await sweep(), [BEHIND_LINE]);
});

test("HEY-31: a ticket that comes to hold a pull request whose conflict was said gets its conflict round", async () => {
  const { sweep, host, fixture } = await loneWorld({ pull: { conflicting: true } });
  host.branchUpdates.answers.set(LONE, { kind: "conflict" });
  await sweep();
  fixture.store.set(nextStepQueued(KEY, LONE, { now: NOW }));
  await sweep();
  assert.deepEqual(find(fixture.store.get(), KEY)!.review, [{ repo: "auth-capture-check", url: LONE }]);
  await wokenPassFinished();
});

test("HEY-31: a pull request a ticket holds under the repository's name before a transfer is left to the ticket", async () => {
  const moved = fakePullUrl("hey-proxie/auth-capture-check", 1);
  const { host, sweep, asked, over } = await loneWorld({ queue: nextStepQueued(KEY, LONE, { now: NOW }) });
  host.seedPull("hey-proxie/auth-capture-check", 1, { feedback: { behind: true } });
  host.pullAt(LONE)!.feedback = {};
  over({ ...host, openPullUrlsOf: async (repository) => (repository === LONE_REPOSITORY ? [moved] : null) });
  await sweep();
  assert.equal(asked(), 0);
});

test("HEY-31: a pull request a running run has opened, and the watch has not put on the run yet, is not pushed to", async () => {
  const running = markRunning(markStarting(queuedWithNoPull(), KEY, { now: NOW - 3 }), KEY, { workspace: "w1", pane: "w1:p1" });
  const { sweep, asked, fixture } = await loneWorld({ queue: running });
  const directory = ticketDirectory(fixture.settings, KEY);
  mkdirSync(directory, { recursive: true });
  recordOpenedPull(directory, { repo: LONE_REPOSITORY, url: LONE });
  await sweep();
  assert.equal(asked(), 0);
});

test("HEY-31: a pull request a ticket comes to hold while it is being read is not updated", async () => {
  const { host, fixture, sweep, asked, over } = await loneWorld();
  over({ ...host, readReviewState: async (url, options) => {
    fixture.store.set(nextStepQueued(KEY, LONE, { now: NOW }));
    return host.readReviewState(url, options);
  } });
  await sweep();
  assert.equal(asked(), 0);
});

test("HEY-31: a pull request of a ticket the tracker settled is left alone, and not even read", async () => {
  const { sweep, asked, host } = await loneWorld({ queue: nextStepQueued(KEY, LONE, { now: NOW, more: { trackerState: "completed" } }) });
  await sweep();
  assert.deepEqual([asked(), host.calls.filter((call) => call.startsWith("readPullFeedback "))], [0, []]);
});

test("HEY-31: a draft no ticket holds is brought up to date as any other open pull request is", async () => {
  const { sweep } = await loneWorld({ seed: { view: { isDraft: true } } });
  assert.deepEqual(await sweep(), [BEHIND_LINE]);
});

test("HEY-31: a pass that fails is said as its own, not as the tickets' sweep", async () => {
  const { host, sweep, over } = await loneWorld();
  over({ ...host, openPullUrlsOf: async () => { throw new Error("the host fell over\n  at list"); } });
  assert.deepEqual(await sweep(), ["the pull requests no ticket holds could not all be looked at: the host fell over"]);
});

/** What two sweeps log of the lone pull request, its author as `trust` says, when its feedback cannot be read. */
async function sweptUnread(trust: "inside" | "outside"): Promise<string[][]> {
  const { host, sweep, over } = await loneWorld({ seed: { trust } });
  over({ ...host, readPullFeedback: async () => null });
  return [await sweep(), await sweep()];
}

test("HEY-31: an org pull request that cannot be read is said once, and an outside author's not at all", async () => {
  const said = "a11ign/auth-capture-check #1 could not be read, so whether it needs its base was not checked; the next watch asks again";
  assert.deepEqual([await sweptUnread("inside"), await sweptUnread("outside")], [[[`${said} level=info`], []], [[], []]]);
});

test("HEY-31: where the repositories cannot be named, the pass says so once and does nothing", async () => {
  const context = { codeHost: { updateBranch: async () => ({ kind: "updated" as const }) }, refusedHeads: new Set<string>() } as unknown as PoolContext;
  const said = await logged(async () => {
    await sweepUnheldPulls(context, unnamed);
    await sweepUnheldPulls(context, unnamed);
  });
  assert.deepEqual(linesOf(said), ["the open pull requests no ticket holds could not be listed: the host names no primary"]);
});
