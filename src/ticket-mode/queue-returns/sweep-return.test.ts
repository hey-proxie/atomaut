/**
 * HEY-545: a pull request no ticket holds and nobody follows is put back once when GitHub could not start its jobs, over run 52299569802 and #3070's arming events.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { loadSignals } from "../board-signals/store.ts";
import { addFollowed } from "../followed-pulls/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { syncTicketlessPulls } from "../ticketless-pulls/sweep.ts";
import { ARMED_EVENTS, ejection, logOf, REAL, recordedFailure, WORDS } from "./fixture.ts";
import type { Answer, AskedPull, World } from "./fixture.types.ts";

const REPOSITORY = "hey-proxie/atomaut";
const URL = `https://github.com/${REPOSITORY}/pull/3070`;
const HEAD = "d".repeat(40);

const removed = (...n: number[]) => ({ queue: { queued: false, removals: n.map(ejection) } });

/** Sweep a pull request read as `feedback` and assert that only the reads every sweep makes were made. */
async function assertOnlyShared(feedback: Partial<PullFeedback>): Promise<void> {
  const { world, sweep } = await board({ feedback });
  await sweep();
  assert.deepEqual(world.calls, ["openPullUrlsOf", "readReviewState", "readPullFeedback"]);
}

/** A board over a world changed by `over`, whose entries hold no pull request, and a sweep of it. */
async function board(over: Partial<World> = {}) {
  const world: World = { feedback: removed(0), state: {}, events: ARMED_EVENTS, failure: await recordedFailure(), asked: [], calls: [], ...over };
  const stateDirectory = temporaryDirectory("unstarted-sweep-");
  const codeHost = codeHostOver(world);
  const restarted = () => ({ settings: { stateDir: stateDirectory, filing: { dailyCap: 10 } }, source: {}, deps: {}, reviewer: {}, codeHost, store: { get: () => ({ entries: [] }) }, ownLogin: { value: null }, now: () => ejection(0).at + 120_000 }) as unknown as PoolContext;
  const sweep = () => logOf(() => syncTicketlessPulls(restarted(), async () => [REPOSITORY]));
  return { world, stateDirectory, sweep };
}

/** A code host that answers from `world`, noting each read in its `calls` and each ask in `asked`. */
function codeHostOver(world: World) {
  const counted = (name: string, value: Answer) => async () => { world.calls.push(name); return value(); };
  return {
    readOwnLogin: async () => "worker[bot]",
    openPullUrlsOf: counted("openPullUrlsOf", () => [URL]),
    readReviewState: counted("readReviewState", () => ({ head: HEAD, trust: "inside", settled: true, view: { reviews: [] }, reviews: [], ...world.state })),
    readPullFeedback: counted("readPullFeedback", () => ({ head: HEAD, approvedAtHead: true, conflicting: false, failing: [], failedAt: null, armed: false, ...world.feedback })),
    readPullRecord: counted("readPullRecord", () => ({ state: "open", head: HEAD, holdEvents: world.events })),
    readQueueFailure: counted("readQueueFailure", () => world.failure),
    requestStackMerge: async ({ repo, number }: AskedPull) => { world.asked.push(`${repo}#${number}`); },
  };
}

test("HEY-545: an armed pull request GitHub could not start a job for is put back once, and the log says why with the run", async () => {
  const { world, sweep } = await board();
  const log = await sweep();
  assert.deepEqual(world.asked, [`${REPOSITORY}#3070`]);
  assert.ok(log.includes(`ticketless: hey-proxie/atomaut #3070 at dddddddd: ${WORDS}; the arm bot was asked to queue it again`), log);
  await sweep();
  assert.equal(world.asked.length, 1);
  assert.equal(world.calls.filter((call) => call === "readQueueFailure").length, 1, "a removal already judged is not read again, also after a restart");
  world.feedback = removed(0, 1);
  const again = await sweep();
  assert.equal(world.asked.length, 1, "a second removal makes no request");
  assert.match(again, /already put back once at this head, so it is left to you/);
});

test("HEY-545: one that was never armed, a real failure, a draft and a fork are not put back", async () => {
  const unarmed = await board({ events: ARMED_EVENTS.slice(1) });
  assert.match(await unarmed.sweep(), /not queued again: it was not armed when it entered the queue/);
  const unread = await board();
  unread.world.events = undefined as never;
  assert.match(await unread.sweep(), /whether it was armed when it entered the queue could not be read/);
  const real = await board({ failure: REAL });
  const draft = await board({ state: { view: { reviews: [], isDraft: true } } });
  const fork = await board({ feedback: { ...removed(0), fromFork: true } });
  const moved = await board({ state: { head: "e".repeat(40) } });
  await Promise.all([real, draft, fork, moved].map((other) => other.sweep()));
  const asked = [unarmed, unread, real, draft, fork, moved].flatMap(({ world }) => world.asked);
  assert.deepEqual(asked, []);
});

test("HEY-545: an outside author's pull request is put back too", async () => {
  const { world, sweep } = await board({ state: { trust: "outside" } });
  await sweep();
  assert.equal(world.asked.length, 1);
});

const timedOut = { queue: { queued: false, removals: [{ ...ejection(0), reason: "checks_timed_out" }] } };

test("HEY-679: an armed pull request the queue's time ran out on is put back with no run read; one never armed is not", async () => {
  const armed = await board({ feedback: timedOut });
  const log = await armed.sweep();
  assert.match(log, /the merge queue's time for its checks ran out; the arm bot was asked to queue it again/);
  assert.deepEqual([armed.world.asked.length, armed.world.calls.includes("readQueueFailure")], [1, false]);
  await armed.sweep();
  assert.equal(armed.world.asked.length, 1);
  const unarmed = await board({ feedback: timedOut, events: ARMED_EVENTS.slice(1) });
  assert.match(await unarmed.sweep(), /not queued again: it was not armed when it entered the queue/);
  assert.deepEqual(unarmed.world.asked, []);
});

test("HEY-545: a followed pull request is left to the following", async () => {
  const { world, stateDirectory, sweep } = await board();
  addFollowed(stateDirectory, { url: URL, since: 1 });
  await sweep();
  assert.deepEqual([world.asked, world.calls.includes("readQueueFailure")], [[], false]);
});

test("HEY-545: a sweep over pull requests the queue did not remove reads no run and no record", async () => {
  const unremoved = [{ queue: { queued: true, removals: [] } }, { armed: true, queue: { queued: false, removals: [] } }, { state: "merged" as const }];
  for (const feedback of unremoved) await assertOnlyShared(feedback);
});

test("HEY-545: a removal by a person, and a fork's, are not put back and their run is not read; an outside author's raises no signal", async () => {
  const byPerson = await board({ feedback: { queue: { queued: false, removals: [{ ...ejection(0), actor: "a-person" }] } } });
  const fork = await board({ feedback: { ...removed(0), fromFork: true } });
  const outside = await board({ state: { trust: "outside", view: { reviews: [], mergeStateStatus: "BLOCKED" } } });
  await Promise.all([byPerson, fork, outside].map(({ sweep }) => sweep()));
  assert.deepEqual([byPerson, fork].flatMap(({ world }) => world.calls.filter((call) => call === "readQueueFailure")), []);
  assert.deepEqual(loadSignals(outside.stateDirectory), []);
});
