/** HEY-537: the register of the work a pool starts and does not wait for. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { hintedReadsOf } from "../change-hints/pool-reads.ts";
import { takeTurn } from "../change-hints/watch-turns.ts";
import { watchCiSpend } from "../ci-spend/watch.ts";
import { fleetHeld } from "../filled-tickets/fleet-held.ts";
import { lookAtReviewers } from "../pool-resume/owed-look.ts";
import { releasingAfter, untilOnly } from "../pool-settle/pool-settled-fixture.ts";
import { readoptCrashed } from "../pool-start/pool-readopt.ts";
import { refreshStartReads } from "../pool-start/pool-start-reads.ts";
import { claimTicket } from "../pool-start/tracker-start-writes.ts";
import { finishCheckRun } from "../pool-tracker/pool-check-runs.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import type { WatchAction } from "../wait-on/wait-watch.types.ts";
import { herdrName } from "./pool.ts";
import { newPoolContext } from "./pool-context.ts";
import type { PoolContext } from "./pool-context.types.ts";
import { poolFixture } from "./pool-fixture.ts";
import type { PoolDependencies } from "./pool-seams.types.ts";
import { contextWorkNames, contextWorkSettled, underWay, underWayStillReported, workNames, workSettled } from "./work-under-way.ts";
import type { StartCase } from "./work-under-way.types.ts";

function held() {
  const { promise: work, resolve: end }: PromiseWithResolvers<void> = Promise.withResolvers();
  return { work, end };
}

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

test("HEY-537: a second piece of work named like the held one is waited for", async () => {
  const names = ["a read blockers:NBF-1", "another read blockers:NBF-1"];
  let isSettled = false;
  const waiting = (async () => {
    await untilOnly({ workNames: () => names }, "blockers:NBF-1");
    isSettled = true;
  })();
  await turn();
  assert.equal(isSettled, false);
  names.pop();
  await waiting;
});

test("HEY-537: a wait ends only once the work begun while it waits has ended too, and the names follow what is held", async () => {
  const owner = {};
  const [first, second] = [held(), held()];
  void underWay(owner, "first", first.work);
  let isSettled = false;
  const waiting = (async () => {
    await workSettled(owner);
    isSettled = true;
  })();
  void underWay(owner, "second", second.work);
  assert.deepEqual(workNames(owner), ["first", "second"]);
  first.end();
  await turn();
  assert.deepEqual([isSettled, workNames(owner)], [false, ["second"]]);
  second.end();
  await waiting;
  assert.deepEqual(workNames(owner), []);
});

test("HEY-537: work that fails is dropped, still fails for its caller, and fails no wait", async () => {
  const owner = {};
  const given = underWay(owner, "refused", Promise.reject(new Error("refused")));
  const waiting = workSettled(owner);
  await assert.rejects(given, /refused/);
  await waiting;
  assert.deepEqual(workNames(owner), []);
});

test("HEY-537: a wait for one owner does not wait for another's work", async () => {
  const [mine, theirs] = [{}, {}];
  const other = held();
  void underWay(theirs, "theirs", other.work);
  await workSettled(mine);
  assert.deepEqual(workNames(theirs), ["theirs"]);
  other.end();
});

const PULL = "https://github.com/a11ign/agent-org/pull/244";

/** The context of a pool over NBF-1 queued, with `over` as its dependencies. No pass has run, so it has nothing under way. */
function quietContext(over: Partial<PoolDependencies> = {}) {
  const made = poolFixture({ keys: ["NBF-1"] });
  return { made, context: newPoolContext(made.store, made.deps(over)) };
}

/** The first rejection the process hears as unhandled once `start` has run. */
async function unhandledFrom(start: WatchAction): Promise<unknown> {
  const heard = Promise.withResolvers<unknown>();
  const restore = hearingAlone(heard.resolve);
  try {
    start();
    return await Promise.race([heard.promise, delay(1000, "nothing was reported")]);
  } finally {
    restore();
  }
}

/** Makes `listener` the only one of unhandled rejections until the returned function puts the test runner's own back. */
function hearingAlone(listener: NodeJS.UnhandledRejectionListener): WatchAction {
  const others = process.rawListeners("unhandledRejection") as NodeJS.UnhandledRejectionListener[];
  process.removeAllListeners("unhandledRejection");
  process.once("unhandledRejection", listener);
  return () => {
    process.removeAllListeners("unhandledRejection");
    for (const other of others) process.on("unhandledRejection", other);
  };
}

test("HEY-537: a failure of work its starter does not await is still reported as unhandled", async () => {
  const lost = new Error("lost");
  assert.equal(await unhandledFrom(() => { void underWayStillReported({}, "lost", Promise.reject(lost)); }), lost);
});

/** Each case starts one piece of work by the function that defines it, and names what the register calls it. */
const STARTED: readonly StartCase[] = [
  { work: "the claim of a ticket", names: ["NBF-1: its claim in the tracker"], start: () => {
    const claim = held();
    const made = poolFixture({ keys: ["NBF-1"] });
    const context = newPoolContext(made.store, made.deps({ source: { ...made.deps({}).source, claim: () => claim.work } }));
    claimTicket(context, "NBF-1");
    return { context, end: claim.end };
  } },
  { work: "the local reads of blockers and plans", names: ["the local read of the blockers of NBF-1", "the local read of the plans of the queued runs"], start: () => {
    const made = poolFixture({ keys: ["NBF-1"] });
    const context = newPoolContext(made.store, made.deps({ source: { ...made.deps({}).source, blockers: undefined, projectSummaries: undefined } }));
    refreshStartReads(context, async () => {});
    return { context };
  } },
  { work: "the look at the reviewers a restart took", names: ["the look at the reviewers a restart took"], start: () => {
    const { context } = quietContext();
    lookAtReviewers(context, "boot", undefined);
    return { context };
  } },
  { work: "the read of the fleet's leases", names: ["the read of the fleet's leases"], start: () => {
    const context = { ...quietContext().context, fleetReads: { fleetLeases: async () => "[]" } } as unknown as PoolContext;
    fleetHeld(context);
    return { context };
  } },
  { work: "the CI spend watch", names: ["the CI spend watch"], start: () => {
    const codeHost = { ...createFakeCodeHost(), readBranchCi: async () => [] };
    const { context } = quietContext({ codeHost } as unknown as Partial<PoolDependencies>);
    void watchCiSpend(context);
    return { context };
  } },
  { work: "a hinted read of how a pull request stands", names: [`a hinted read of how ${PULL} stands`], start: () => {
    const { context } = quietContext({ codeHost: createFakeCodeHost() });
    void hintedReadsOf(context).recordStanding(PULL);
    return { context };
  } },
  { work: "a hinted read of pull requests", names: [`a hinted read of ${PULL}`], start: () => {
    const { context } = quietContext({ codeHost: createFakeCodeHost() });
    void hintedReadsOf(context).readPulls([PULL]);
    return { context };
  } },
  { work: "a watch of the feedback", names: ["a watch of the feedback"], start: () => {
    const { context } = quietContext();
    const watch = held();
    void takeTurn(context, null, () => watch.work);
    return { context, end: watch.end };
  } },
  { work: "the end of a check run", names: ["the end of the check run c1"], start: () => {
    const { context } = quietContext();
    void finishCheckRun(context, { id: "c1", mode: "verify" } as unknown as Parameters<typeof finishCheckRun>[1], "not an outcome");
    return { context };
  } },
  { work: "the take of a ticket after a restart", names: ["NBF-1: the take of its ticket after a restart"], start: () => {
    const { made, context } = quietContext();
    context.store.set(replace(made.store.get(), "NBF-1", (entry) => ({ ...entry, phase: "finished" as const, outcome: { kind: "crashed" as const, reason: "gone" } })));
    readoptCrashed(context, [{ label: herdrName("NBF-1"), status: "working", workspace: "w1" } as unknown as Parameters<typeof readoptCrashed>[1][number]]);
    return { context };
  } },
];

for (const { work, names, start } of STARTED) {
  test(`HEY-537: ${work} is registered as work under way until it ends`, async () => {
    const { context, end = () => {} } = start();
    await releasingAfter(end, () => {
      for (const name of names) assert.ok(workNames(context).includes(name), workNames(context).join("; "));
    });
    await contextWorkSettled(context);
    assert.deepEqual(workNames(context), []);
  });
}

for (const [state, name] of [["claudeLogin", "the read of the Claude login"], ["hostAlerts", "the read of the host's alerts"]] as const) {
  test(`HEY-537: ${name} the context keeps is named and waited for`, async () => {
    const { context } = quietContext();
    const read = held();
    context[state].pending = read.work;
    void read.work.then(() => { context[state].pending = null; });
    assert.deepEqual(contextWorkNames(context), [name]);
    let isSettled = false;
    const waiting = (async () => {
      await contextWorkSettled(context);
      isSettled = true;
    })();
    await turn();
    assert.equal(isSettled, false);
    read.end();
    await waiting;
    assert.deepEqual(contextWorkNames(context), []);
  });
}
