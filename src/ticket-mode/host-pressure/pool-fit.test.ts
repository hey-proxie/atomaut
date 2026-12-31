/** HEY-143: the pool starts what fits the host, keeps why the rest waits where it is seen, and starts it by itself once it fits */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { IdleReason } from "../background-work/idle-reason.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { waitNote } from "../board-view/pull-status-and-notes/waits-text.ts";
import type { WaitingAsk } from "../jobserver/index.types.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { restartLostRereview } from "../pool-reviewers/pool-review-by-hand.ts";
import { reviewerWordOn } from "../pool-reviewers/pool-reviewers.ts";
import { startGreenReviewers } from "../pool-reviewers/pool-reviewers/green-head-pass.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { fitHold, saidWhyIdle } from "../pool-start/start-holds.ts";
import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../queue/run-log.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import type { Look } from "../reviewer-port/reviewer-memory-file.types.ts";
import { loadReviewerGate, readReviewerMemory, REVIEWER_LOGIN, reviewerMemoryPath } from "../reviewer-port/reviewer-port.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { idleFillOf } from "../server/serving/idle-fill.ts";
import type { HostView } from "./admission.types.ts";
import { fitGate, waitFor, waitKept } from "./pool-fit.ts";
import type { HostOptions, ReviewerOptions } from "./pool-fit.types.ts";
import { FLOOR, GB, hostSample } from "./samples.test.support.ts";

/** A lease that takes nothing, so the host is not one with nothing under way, which always starts one. */
const HELD_LEASE = { id: "l", unit: null, name: "shell", jobs: 0, memoryBytes: 0, pid: 1, at: 0, baselineBytes: 0 };

/** A pool of `keys` on a host with `free` GB, which `host.view` may change. */
function watched(keys: readonly string[], free: number) {
  const made = poolFixture({ keys });
  const host = { view: hostWith(free) };
  const pool = made.restart({ hostView: () => host.view });
  const opened = (): number => made.herdr.calls.filter((arguments_) => arguments_.includes("create")).length;
  return { ...made, pool, host, opened };
}

/** The host the pool is given: `free` GB available as of `at`, in `state`. */
function hostWith(free: number, { at = 0, state = "calm" }: Readonly<HostOptions> = {}): HostView {
  return { sample: hostSample({ at, availableBytes: free * GB + FLOOR }), state: { state, why: state === "calm" ? "nothing stalls" : "memory some 30.0%", quiet: 0 }, ledger: [HELD_LEASE], peaks: {} };
}

test("HEY-143: a run that does not fit waits with its reason, and the pool says why it starts nothing", async () => {
  const run = watched(["NBF-1"], 1);
  const log = await boardLogOf(() => run.pool.tick());
  assert.match(log.join(""), /fill: 1 queued that the host cannot take now: NBF-1 \(needs 4\.0 GB\) level=info$/m);
  assert.equal(run.opened(), 0);
  assert.equal(run.entry("NBF-1").phase, "queued");
  const reason = "waits for memory: needs about 4.0 GB (assumed: no worker run of its kind has been measured), 0.0 GB free; 2 cores and 2.0 GB kept for short work";
  assert.deepEqual(run.entry("NBF-1").fitWait, { wait: reason, brief: "needs 4.0 GB", on: "memory" });
  assert.match(waitNote(run.entry("NBF-1"), run.store.get().entries) ?? "", new RegExp(reason.replaceAll(/[()]/g, String.raw`\$&`)));
  assert.equal(run.pool.figures().runs.holding, "1 queued that the host cannot take now: NBF-1 (needs 4.0 GB)");
  assert.deepEqual(run.pool.heldForFit(), [{ run: "NBF-1", wait: reason, brief: "needs 4.0 GB", on: "memory" }]);
});

test("HEY-143: it starts on its own once it fits, and its wait is taken off", async () => {
  const run = watched(["NBF-1"], 1);
  await run.pool.tick();
  run.host.view = hostWith(8, { at: 200 });
  await run.pool.tick();
  assert.equal(run.entry("NBF-1").phase, "running");
  assert.equal(run.entry("NBF-1").fitWait, undefined);
  assert.deepEqual(run.pool.heldForFit(), []);
  assert.equal(run.pool.figures().runs.holding, null);
});

test("HEY-143: one pass does not give the same free memory to two runs, before the host's next sample shows the first", async () => {
  const run = watched(["NBF-1", "NBF-2"], 4);
  await run.pool.tick();
  assert.deepEqual([run.entry("NBF-1").phase, run.entry("NBF-2").phase], ["running", "queued"]);
  assert.equal(run.entry("NBF-2").fitWait?.brief, "needs 4.0 GB");
  await run.pool.tick();
  assert.equal(run.entry("NBF-2").phase, "queued", "nor does the next pass, on the same sample");
});

test("HEY-431: of two one-core workers asked in one pass, one takes a core of the reserve and the other waits", () => {
  const run = watched(["NBF-0"], 24);
  const queue = run.store.get();
  run.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "running" } as Entry] });
  const lease = { ...HELD_LEASE, jobs: 13 };
  run.host.view = { ...hostWith(24), ledger: [lease], peaks: { "run:worker:a/": [{ memoryBytes: GB, cores: 0.5, at: 0 }] } };
  const context = newPoolContext(run.store, { settings: run.settings, source: { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] }, codeHost: createFakeCodeHost("worker-bot"), reviewer: createFakeReviewer(), ...programStandIns(),
    hook: { node: "n", bin: "b" }, herdr: run.herdr.run, now: () => 100, hostView: () => run.host.view });
  const ask = (label: string) => waitFor(context, label, { role: "worker", keys: ["run:worker:a/"] });
  assert.equal(ask("NBF-1"), null);
  assert.equal(ask("NBF-2")?.brief, "needs 1 core");
});

test("HEY-143: nothing starts while the host is under pressure, the publish and new-ticket runs too, and the idle fill is held", async () => {
  const run = watched([], 24);
  run.host.view = hostWith(24, { state: "pressure" });
  run.store.set({ ...run.store.get(), publish: { phase: "queued", urls: ["https://github.com/a11ign/nbl-ui-netbox/pull/1"], queuedAt: 0 } as never,
    writers: [{ id: "w1", phase: "queued", queuedAt: 0 } as never] });
  await run.pool.tick();
  assert.equal(run.opened(), 0);
  assert.deepEqual(run.pool.heldForFit().map(({ run: name, brief }) => `${name}: ${brief}`), ["the publish run: host under pressure", "the writer run w1: host under pressure"]);
  assert.equal(run.pool.holdsForPressure(), true);
  let asked = 0;
  const source = { assigned: async () => { asked += 1; return []; } };
  await idleFillOf({ store: run.store, pool: run.pool, queueTickets: async () => [] } as never, { settings: { ...run.settings, idle: { after: 0 } }, source, now: () => 100 } as never)();
  assert.equal(asked, 0);
});

test("HEY-143: what the guard says to a run is typed into it only while it runs", async () => {
  const run = watched(["NBF-1"], 24);
  await run.pool.tick();
  run.status.set("t-NBF-1", "working");
  const unit = runUnitName("NBF-1");
  const typed = (): number => run.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && arguments_.at(-1) === "thawed").length;
  await run.pool.tellRun(unit, "thawed");
  assert.equal(typed(), 1);
  assert.equal(run.pool.phaseOfRun(unit), "running");
  run.store.set({ ...run.store.get(), entries: [{ ...run.entry("NBF-1"), phase: "needs-human" as const } as unknown as Entry] });
  await run.pool.tellRun(unit, "thawed");
  assert.equal(typed(), 1);
  assert.equal(run.pool.phaseOfRun("agent-org-run-NBF_9"), null);
});

const REPO = "a11ign/nbl-ui-netbox";

const peakOfGb = (gb: number) => [{ memoryBytes: gb * GB, cores: 1, at: 0 }];

/** How many reviewers are started for a lost re-review, its look keeping `rereview` or nothing: with no room, on the pass after room is made, and on the one after that. */
async function reviewersOfALostRereview(rereview: NonNullable<Look["rereview"]> | undefined): Promise<number[]> {
  const run = await reviewable(0.5);
  const context = run.context();
  present(run.codeHost.pullAt(run.url), "the pull request at the run url").reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: "h1", at: 1000 }];
  if (rereview !== undefined) context.reviewerMemory.looks.set(`${run.url}@h1`, { at: 2000, body: "", rereview });
  await restartLostRereview(context, run.url);
  const counts = [run.reviewer.started.length];
  run.host.view = hostWith(8, { at: 200 });
  for (let pass = 0; pass < 2; pass += 1) {
    await startGreenReviewers(context);
    counts.push(run.reviewer.started.length);
  }
  return counts;
}

/** A finished run holding a green pull request with no review, on a host with `free` GB, the reviewer on. */
async function reviewable(free: number) {
  await loadReviewerGate();
  const made = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false } });
  const codeHost = createFakeCodeHost("worker-bot");
  const { url } = codeHost.seedPull(REPO, 1, { head: "h1", settled: true, trust: "inside", feedback: {} });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const queue = made.store.get();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  made.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 0, outcome, pullStates: { [url]: "open" } }] });
  const host = { view: hostWith(free) };
  const pool = made.restart({ codeHost, reviewer, hostView: () => host.view });
  const memory = () => readReviewerMemory(reviewerMemoryPath(made.settings.stateDir)).memory;
  const context = (): PoolContext => {
    const context_ = newPoolContext(made.store, { settings: made.settings, source: { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] }, codeHost,
      ...programStandIns(), hook: { node: "n", bin: "b" }, reviewer, herdr: made.herdr.run, now: () => 100_000, hostView: () => host.view });
    context_.reviewerStarted.add(`${url}@h1`);
    return context_;
  };
  return { ...made, pool, codeHost, reviewer, url, host, memory, context };
}

test("HEY-143: a reviewer that does not fit is not recorded as started, and is started by a later look once it fits", async () => {
  const run = await reviewable(0.5);
  await run.pool.startGreenReviewers();
  assert.deepEqual(run.reviewer.started, []);
  assert.equal(run.memory().started.has(`${run.url}@h1`), false);
  assert.deepEqual(run.pool.heldForFit().map(({ run: name, brief }) => `${name}: ${brief}`), ["a review of a11ign/nbl-ui-netbox #1: needs 4.0 GB"]);
  run.host.view = hostWith(8, { at: 200 });
  await run.pool.startGreenReviewers();
  assert.deepEqual(run.reviewer.started, [{ pr: run.url, head: "h1" }]);
  assert.equal(run.memory().started.has(`${run.url}@h1`), true);
  assert.deepEqual(run.pool.heldForFit(), []);
  assert.equal(run.pool.reviewerRunKeys().size, 1, "and its peaks are learnt under a reviewer's key");
});

test("HEY-207: a head that waits for room is not about to be briefed, so the tracker is not read for it", async () => {
  const run = await reviewable(0.5);
  const lines = await boardLogOf(async () => { await run.pool.startGreenReviewers(); });
  assert.deepEqual(run.reviewer.started, []);
  assert.deepEqual(lines.filter((line) => line.includes("could not be refreshed")), [], "the fixture's tracker has no NBF-1, so a read of it would be said");
});

test("HEY-143: a run that does not fit takes no slot, so one behind it that fits starts in its place", () => {
  const made = poolFixture({ keys: ["NBF-1", "NBF-2", "NBF-3"], max: 1 });
  const asked: string[] = [];
  const starts = nextStarts(made.store.get(), { load: 1, cores: 14, now: undefined, fits: (entry) => { asked.push(entry.ticket.key); return asked.length > 1; } });
  assert.deepEqual(starts.map(({ ticket }) => ticket.key), ["NBF-2"]);
  assert.deepEqual(asked, ["NBF-1", "NBF-2"], "and a run with no slot left is not asked about");
});

test("HEY-143: a batch whose first member does not fit starts no member of it", () => {
  const made = poolFixture({ keys: ["NBF-1", "NBF-2", "NBF-3"], max: 3 });
  const queue = made.store.get();
  const entries = queue.entries.map((entry) => (entry.ticket.key === "NBF-3" ? entry : { ...entry, batch: "b1_1" }));
  const starts = nextStarts({ ...queue, entries }, { load: 1, cores: 14, now: undefined, fits: (entry) => entry.ticket.key !== "NBF-1" });
  assert.deepEqual(starts.map(({ ticket }) => ticket.key), ["NBF-3"]);
});

test("HEY-143: the wait of a publish or new-ticket run that was removed goes with it", async () => {
  const run = watched([], 24);
  run.host.view = hostWith(24, { state: "pressure" });
  run.store.set({ ...run.store.get(), writers: [{ id: "w1", phase: "queued", queuedAt: 0 } as never] });
  await run.pool.tick();
  assert.equal(run.pool.heldForFit().length, 1);
  run.store.set({ ...run.store.get(), writers: [] });
  await run.pool.tick();
  assert.deepEqual(run.pool.heldForFit(), []);
});

test("HEY-143: a re-review that replaces a lost reviewer waits to fit, and is started by a later pass once it does", async () => {
  const answered = { replies: [], body: [{ kind: "added" as const, text: "now said" }] };
  for (const rereview of [undefined, answered]) assert.deepEqual(await reviewersOfALostRereview(rereview), [0, 1, 1]);
});

test("HEY-143: an owed re-review whose start is refused is not tried on every pass after", async () => {
  const run = await reviewable(0.5);
  const context = run.context();
  present(run.codeHost.pullAt(run.url), "the pull request at the run url").reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: "h1", at: 1000 }];
  await restartLostRereview(context, run.url);
  run.reviewer.refuseWith("claimed by another instance");
  run.host.view = hostWith(8, { at: 200 });
  await startGreenReviewers(context);
  run.reviewer.refuseWith(null);
  await startGreenReviewers(context);
  assert.deepEqual([run.reviewer.started.length, context.fit.owed.size], [0, 0]);
});

test("HEY-143: a live reviewer whose scope no sample shows yet is something under way, so a run past what is free waits", async () => {
  const run = await reviewable(8);
  const context = run.context();
  context.reviewerStarted.clear();
  await startGreenReviewers(context);
  assert.equal(run.reviewer.started.length, 1);
  run.host.view = { ...hostWith(0.5, { at: 200_000 }), ledger: [] };
  assert.match(waitFor(context, "NBF-9", { role: "worker", keys: ["run:worker:a/"] })?.wait ?? "", /^waits for memory/);
});

/**
 * The wait of a worker past what is free, on an idle host with a reviewer live for a head whose reviews are in `state` (none yet with no `state`), `rereviewed` when a re-review of it was asked. The reviewer is still at
 * work by its pane, so it is not closed.
 */
async function workerWaitBesideALiveReviewer({ state, rereviewed = false }: Readonly<ReviewerOptions>): Promise<string | null> {
  const run = await reviewable(8);
  const context = run.context();
  context.reviewerStarted.clear();
  await startGreenReviewers(context);
  if (state !== undefined) present(run.codeHost.pullAt(run.url), "the pull request at the run url").reviews = [{ author: REVIEWER_LOGIN, state, commit: "h1", at: 1000 }];
  if (rereviewed) context.reviewerRereviewed.add(`${run.url}@h1`);
  await reviewerWordOn(context, run.entry("NBF-1"), [run.url]);
  assert.equal(await run.reviewer.live({ pr: run.url, head: "h1" }), true);
  run.host.view = { ...hostWith(0.5, { at: 200_000 }), ledger: [] };
  return waitFor(context, "NBF-9", { role: "worker", keys: ["run:worker:a/"] })?.wait ?? null;
}

test("HEY-290: a live reviewer whose verdict is posted on the head has finished, so an idle host starts a run past what is free", async () => {
  for (const state of ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"] as const) assert.equal(await workerWaitBesideALiveReviewer({ state }), null, state);
});

test("HEY-290: a live reviewer with no verdict yet, or with a re-review under way, is still reviewing, so a run past what is free waits", async () => {
  for (const reviews of [{}, { state: "CHANGES_REQUESTED", rereviewed: true }, { state: "DISMISSED", rereviewed: true }] as const) assert.match(await workerWaitBesideALiveReviewer(reviews) ?? "", /^waits for memory/);
});

test("HEY-143: the wait of a replacement reviewer outlasts the look that found no room for it", async () => {
  const run = await reviewable(0.5);
  const context = run.context();
  context.reviewerReposts.set(`${run.url}@h1`, { attempts: 3, retryAt: 0, reason: "no verdict file" });
  await reviewerWordOn(context, run.entry("NBF-1"), [run.url]);
  assert.deepEqual(run.reviewer.started, []);
  assert.deepEqual(context.fit.waits.keys().toArray(), ["a review of a11ign/nbl-ui-netbox #1"]);
});

test("HEY-156: a reviewer is not held behind a greedy reading, and a worker is", async () => {
  const run = await reviewable(24);
  const reading = { id: "l", unit: "agent-org-run-HEY_140", name: "dev-loop", jobs: 16, memoryBytes: 12 * GB, pid: 2, at: 0, baselineBytes: 0 };
  run.host.view = { sample: hostSample({ load: 3 }), state: { state: "calm", why: "nothing stalls", quiet: 0 }, ledger: [reading], peaks: {} };
  const context = run.context();
  assert.equal(waitKept(context, "a review", { role: "reviewer", keys: ["run:reviewer:a"] }), null);
  assert.equal(context.fit.waits.has("a review"), false);
  assert.match(waitKept(context, "a worker", { role: "worker", keys: ["run:worker:a"] })?.wait ?? "", /^waits for CPU: needs 1 core/);
});

test("HEY-172: admission asks the key of the repository the board placed a run in, not the heavy readings of the unknown kind", async () => {
  const made = poolFixture({ keys: ["A11-673"], clones: { control: "/repos/control" } });
  const queue = made.store.get();
  made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, plannedRepo: "control", hasNoProjectRepo: true as const, ticket: { ...entry.ticket, projectSummary: "", labels: [{ name: "Ticket mode" }] } as unknown as Entry["ticket"] })) });
  const peaks = { "run:worker:unknown/Ticket mode": peakOfGb(16.7), "run:worker:control/Ticket mode": peakOfGb(0.4) };
  const pool = made.restart({ hostView: () => ({ ...hostWith(4), peaks }) });
  await pool.tick();
  assert.equal(made.entry("A11-673").phase, "running");
  assert.equal(pool.figures().runs.holding, null);
});

test("HEY-364: a preflight that does not pass states no level, since it is a fault of the host and not the board working as meant", async () => {
  const context = { idleSaid: new IdleReason() } as unknown as PoolContext;
  const log = await boardLogOf(async () => saidWhyIdle(context, "the host's preflight disk does not pass (full), so no ticket run starts"));
  assert.match(log.join(""), /so no ticket run starts$/m);
  assert.doesNotMatch(log.join(""), /level=/);
});

/** A host of `cores` cores with `free` GB, whose filled runs are learnt to take 4 GB and one core. */
const smallHost = (free: number, cores: number): HostView => ({ ...hostWith(free), sample: hostSample({ cores, availableBytes: free * GB + FLOOR }),
  peaks: { "run:worker:unknown": peakOfGb(4) } });

/** The pass of `filledBoard` on `view`, its person's ticket held, as the gate answers it for both filled tickets, the second with `second` set over it. */
function gateBoth(view: HostView, second: Record<string, unknown> = {}) {
  const run = filledBoard();
  run.host.view = view;
  const context = newPoolContext(run.store, { settings: run.settings, source: { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] }, codeHost: createFakeCodeHost("worker-bot"), reviewer: createFakeReviewer(), ...programStandIns(),
    hook: { node: "n", bin: "b" }, herdr: run.herdr.run, now: () => 100, hostView: () => run.host.view });
  run.set("P-1", { sessionWait: "a session holds it" });
  run.set("F-2", second);
  const gate = fitGate(context);
  const fits = [gate.fits(run.entry("F-1")), gate.fits(run.entry("F-2"))];
  return { fits, wait: gate.waiting.get("F-2"), claimed: context.fit.claims.map((claim) => claim.for) };
}

/** A pool of two filled tickets and a person's one on a host with room for all, whose budget and waiting asks the test sets. */
function filledBoard() {
  const made = poolFixture({ keys: ["F-1", "F-2", "P-1"], max: 7 });
  let queue = made.store.get();
  for (const key of ["F-1", "F-2"]) queue = logEvent(queue, key, { at: 1, body: { kind: "queued", model: "sonnet", effort: "high", planFirst: false, by: "board", reason: "idle-fill" } });
  made.store.set(queue);
  const host = { view: hostWith(64), waiting: [] as WaitingAsk[], asked: 0 };
  const pool = made.restart({ hostView: () => host.view, budgetWaits: () => (host.asked += 1, host.waiting) });
  const set = (key: string, change: Record<string, unknown>): void => {
    const current = made.store.get();
    made.store.set({ ...current, entries: current.entries.map((entry) => (entry.ticket.key === key ? { ...entry, ...change } as Entry : entry)) });
  };
  const phases = (): string[] => ["F-1", "F-2"].map((key) => made.entry(key).phase);
  const pass = async (): Promise<void> => {
    await pool.tick();
    await poolWorkSettled();
    await pool.tick();
  };
  return { ...made, pool, host, set, phases, pass };
}

test("HEY-572: a person's ticket that waits on a fleet job holds no filled ticket on a calm host", async () => {
  const run = filledBoard();
  run.set("P-1", { phase: "running", working: { slotFreedAt: 1, waits: [{ kind: "fleetJob", id: "fj-1" }] } });
  await run.pool.tick();
  assert.deepEqual(run.phases(), ["running", "running"]);
});

testEach("HEY-572: a person's ticket that waits for cores or memory still holds a filled one", [
  { name: "a command short of cores", reason: "calm: no core is free", line: 'gives way to P-1, which waits for cores for "replay"' },
  { name: "a command short of memory", reason: "waits for memory: needs about 4.0 GB, 1.0 GB free", line: 'gives way to P-1, which waits for memory for "replay"' },
], async ({ reason, line }) => {
  const run = filledBoard();
  run.set("P-1", { phase: "running", working: { slotFreedAt: 1 } });
  run.host.waiting = [{ name: "replay", unit: runUnitName("P-1"), since: 0, waitedMs: 0, reason }];
  await run.pool.tick();
  assert.deepEqual(run.phases(), ["queued", "queued"]);
  assert.equal(run.entry("F-1").fitWait?.wait, line);
});

testEach("HEY-572: a person's queued start that had no room still holds a filled one, in the pass that refused it and the next", [
  { name: "no cores", view: (): HostView => ({ ...hostWith(64), state: { state: "busy", why: "no core is free", quiet: 0 }, ledger: [{ ...HELD_LEASE, jobs: 32 }] }), line: "gives way to P-1, which waits for cores to start" },
  { name: "no memory", view: (): HostView => hostWith(1), line: "gives way to P-1, which waits for memory to start" },
], async ({ view, line }) => {
  const run = filledBoard();
  const [first, second, person] = run.store.get().entries;
  run.store.set({ ...run.store.get(), entries: [person, first, second] });
  run.host.view = view();
  await run.pool.tick();
  assert.deepEqual(run.phases(), ["queued", "queued"]);
  assert.equal(run.entry("F-1").fitWait?.wait, line);
  run.store.set({ ...run.store.get(), entries: [first, second, person].map(({ ticket }) => run.entry(ticket.key)) });
  await run.pool.tick();
  assert.equal(run.entry("F-1").fitWait?.wait, line);
});

test("HEY-572: a filled ticket ahead of a person's waits one pass for a place, the person's starts, and then the filled one", async () => {
  const run = filledBoard();
  await run.pool.tick();
  assert.equal(run.entry("P-1").phase, "running");
  assert.deepEqual(run.phases(), ["queued", "queued"]);
  assert.equal(run.entry("F-1").fitWait?.wait, "gives way to P-1, which waits for a place to start");
  await run.pool.tick();
  assert.deepEqual(run.phases(), ["running", "running"]);
});

test("HEY-632: with room for a person's ticket after it, a second filled ticket starts beside the first", async () => {
  const run = filledBoard();
  run.set("P-1", { sessionWait: "a session holds it" });
  await run.pool.tick();
  assert.deepEqual(run.phases(), ["running", "running"]);
});

testEach("HEY-632: a further filled ticket waits, and claims nothing, when a person's would find no room after it", [
  { name: "memory", view: smallHost(12, 16), line: "waits for memory: a person's ticket would find too little after it" },
  { name: "cores", view: smallHost(64, 5), line: "waits for cores: a person's ticket would find too few after it" },
], ({ view, line }) => {
  assert.deepEqual(gateBoth(view), { fits: [true, false], wait: { wait: line, brief: line, givesWay: true }, claimed: ["F-1"] });
});

testEach("HEY-632: both start with a little more room, and a round, which is no new work, needs none", [
  { name: "memory", view: smallHost(16, 16), second: {} },
  { name: "cores", view: smallHost(64, 8), second: {} },
  { name: "a round", view: smallHost(12, 16), second: { review: [] } },
], ({ view, second }) => {
  assert.deepEqual(gateBoth(view, second).fits, [true, true]);
});

test("HEY-632: the first filled ticket starts where a person's would find no room after it", () => {
  assert.equal(gateBoth(smallHost(8, 3)).fits[0], true);
});

test("HEY-572: a pass asks the budget what waits at most once", async () => {
  const run = filledBoard();
  run.set("P-1", { phase: "finished" });
  run.host.waiting = [{ name: "replay", unit: runUnitName("P-1"), since: 0, waitedMs: 0, reason: "r" }];
  const context = newPoolContext(run.store, { settings: run.settings, source: { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] }, codeHost: createFakeCodeHost("worker-bot"), reviewer: createFakeReviewer(), ...programStandIns(),
    hook: { node: "n", bin: "b" }, herdr: run.herdr.run, now: () => 100, hostView: () => run.host.view, budgetWaits: () => (run.host.asked += 1, run.host.waiting) });
  const gate = fitGate(context);
  assert.equal(gate.fits(run.entry("P-1")), true);
  assert.equal(run.host.asked, 0, "a pass asked about no filled start makes no reading");
  gate.fits(run.entry("F-1"));
  gate.fits(run.entry("F-2"));
  assert.equal(run.host.asked, 1);
});

test("HEY-572: a run an earlier gate of the pass admitted waits for no place", () => {
  const run = filledBoard();
  run.set("P-1", { blockers: [], blockersReadAt: 100, paths: [] });
  const context = newPoolContext(run.store, { settings: run.settings, source: { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] }, codeHost: createFakeCodeHost("worker-bot"), reviewer: createFakeReviewer(), ...programStandIns(),
    hook: { node: "n", bin: "b" }, herdr: run.herdr.run, now: () => 100, hostView: () => run.host.view });
  const without = fitGate(context);
  without.fits(run.entry("F-1"));
  assert.equal(without.waiting.get("F-1")?.givesWay, true);
  assert.equal(fitGate(context, [run.entry("P-1")]).fits(run.entry("F-1")), true);
});

test("HEY-572: the board's log says once when a ticket begins to give way, with the load, and once when it no longer does", async () => {
  const run = filledBoard();
  run.set("P-1", { phase: "finished" });
  run.host.waiting = [{ name: "replay", unit: runUnitName("P-1"), since: 0, waitedMs: 0, reason: "r" }];
  const lines = async (): Promise<string> => {
    const logged = await boardLogOf(() => run.pool.tick());
    return logged.join("");
  };
  assert.match(await lines(), /F-1 gives way to P-1, which waits for cores for "replay" \(load 1\.0 of 16 cores\)/);
  assert.doesNotMatch(await lines(), /gives way/);
  run.host.waiting = [];
  const ended = await lines();
  assert.match(ended, /F-1 no longer gives way/);
  assert.doesNotMatch(ended, /waits for/, "a wait for another filled ticket is no give-way");
  assert.doesNotMatch(ended, /F-2 no longer gives way.*F-2 no longer gives way/s);
});

test("HEY-572: a run that begins to wait for the host is not said to give way or to stop doing so", async () => {
  const run = watched(["NBF-1"], 1);
  const log = await boardLogOf(() => run.pool.tick());
  assert.equal(run.entry("NBF-1").fitWait?.on, "memory");
  assert.doesNotMatch(log.join(""), /gives way/);
});

test("HEY-523: a run that gives way is not held by the host: it is not in heldForFit, and the board does not say the host cannot take it", async () => {
  const run = filledBoard();
  run.set("P-1", { phase: "finished" });
  run.host.waiting = [{ name: "replay", unit: runUnitName("P-1"), since: 0, waitedMs: 0, reason: "r" }];
  const log = await boardLogOf(() => run.pool.tick());
  assert.equal(run.entry("F-1").fitWait?.givesWay, true);
  assert.equal(run.entry("F-1").fitWait?.brief, 'gives way to P-1, which waits for cores for "replay"');
  assert.deepEqual(run.pool.heldForFit(), []);
  assert.doesNotMatch(log.join(""), /the host cannot take now/);
  assert.doesNotMatch(run.pool.figures().runs.holding ?? "", /the host cannot take now/);
});

test("HEY-523: a host nobody has looked at holds no filled ticket back", async () => {
  const made = filledBoard();
  await made.restart({}).tick();
  assert.equal(made.entry("F-1").phase, "running");
});

testEach("HEY-523: what the board says of the runs the host cannot take counts those past the eighth", [
  { name: "eight", runs: 8, tail: /NBF-7 \(needs 4\.0 GB\)$/ },
  { name: "nine", runs: 9, tail: /; and 1 more$/ },
], ({ runs, tail }) => {
  const unfit = new Map(Array.from({ length: runs }, (_, index) => [`NBF-${index}`, { wait: "w", brief: "needs 4.0 GB" }]));
  assert.match(fitHold(unfit) ?? "", tail);
});

testEach("HEY-523: a run drives the fleet from the board while it is live and its job wait has not ended", [
  { name: "a pending job", change: { phase: "running", working: { waits: [{ kind: "fleetJob", id: "fj-1" }] } }, unit: "NBF-1", drives: true },
  { name: "no job wait", change: { phase: "running", working: { waits: [] } }, unit: "NBF-1", drives: false },
  { name: "a run the queue does not name", change: {}, unit: "NBF-9", drives: false },
], ({ change, unit, drives }) => {
  const made = watched(["NBF-1"], 24);
  made.store.set({ ...made.store.get(), entries: [{ ...made.entry("NBF-1"), ...change } as Entry] });
  assert.equal(made.pool.waitsOnFleetJob(runUnitName(unit)), drives);
});
