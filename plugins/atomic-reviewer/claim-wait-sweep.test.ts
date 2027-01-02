/**
 * HEY-337: a sweep goes on while a claim waits to be read back. The pool is core's and the port is the plugin's real one; GitHub hides the claim on one head from its reads for as long as the test says, and the port's wait ends only when the test lets it.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";

import { present } from "../../src/lib/present.ts";
import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../src/plugins/fakes/code-host.ts";
import { createFakeReviewer, reviewerOver } from "../../src/plugins/fakes/reviewer.ts";
import { createFakeTracker } from "../../src/plugins/fakes/tracker.ts";
import { reviewingHelpers } from "../../src/plugins/handed-to-plugins/reviewing-helpers.ts";
import { REPO } from "../../src/project/project-identity.ts";
import type { HostView } from "../../src/ticket-mode/host-pressure/admission.types.ts";
import { FLOOR, GB, hostSample } from "../../src/ticket-mode/host-pressure/samples.test.support.ts";
import { claimWaitsHeardBy, goingOnWhileClaimsWait, REVIEW_SWEEP_MS } from "../../src/ticket-mode/outside-calls/claim-retry.ts";
import { programStandIns } from "../../src/ticket-mode/pool/fixtures/program-stand-ins.test.support.ts";
import { newPoolContext } from "../../src/ticket-mode/pool/pool-context.ts";
import { poolFixture } from "../../src/ticket-mode/pool/pool-fixture.ts";
import { startGreenReviewers, startGreenReviewersOf } from "../../src/ticket-mode/pool-reviewers/pool-reviewers/green-head-pass.ts";
import { reviewNewHeads } from "../../src/ticket-mode/pool-reviewers/pool-reviewers/new-head-sweep.ts";
import { oneLookAtATime } from "../../src/ticket-mode/pool-reviewers/rereview-starts/look-guard.ts";
import { rereviewOnAsk } from "../../src/ticket-mode/pool-reviewers/unposted-verdicts/asked-rereview.ts";
import type { Outcome } from "../../src/ticket-mode/queue/queue-entries-and-outcomes.ts";
import { MAX_FEEDBACK_ROUNDS } from "../../src/ticket-mode/queue/queue-transitions.ts";
import { emptyQueue } from "../../src/ticket-mode/queue-store/queue.ts";
import { loadReviewerGate, REVIEWER_LOGIN } from "../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { FEEDBACK_MS } from "../../src/ticket-mode/server.ts";
import { parseTicketSettings } from "../../src/ticket-mode/settings/settings-parse.ts";
import type { RestoreLog, SlowPoolOptions, StatusWrite, UntilCondition } from "./claim-wait-sweep.types.ts";
import type { LogAct } from "./index.types.ts";
import { atomicReviewerPort } from "./port.ts";
import { answeredReviewDiff } from "./review-diff.test.support.ts";

const urlOf = (number: number): string => `https://github.com/${REPO}/pull/${number}`;
/** The pull request whose claim is hidden, first in every sweep, and the one after it. */
const SLOW = 7;
const NEXT = 8;
const OTHER = 9;
const headOf = (number: number): string => `h${number}`;
const NOW = Date.UTC(2026, 11, 23, 9);
/** The GB over the host's floor that one reviewer fits in and two do not. */
const ROOM_FOR_ONE = 4;

/** A herdr that lists each label in `running` as a working agent. */
const herdrOf = (running: Set<string>) => (arguments_: string[]): string => {
  const listed = [...running].map((label) => ({ label, workspace_id: `w-${label}`, agent_status: "working", name: null, agent_session: { value: `session-${label}` } }));
  if (arguments_.includes("list")) return JSON.stringify({ result: { agents: listed, workspaces: listed } });
  return JSON.stringify({ type: "ok" });
};

/** One pool over the real port, with the claim on `SLOW`'s head hidden and the port's waits held until `letGo`, on the host `hostView` shows when one is given. */
async function slowClaimPool({ hostView }: SlowPoolOptions = {}) {
  await loadReviewerGate();
  const hidden = new Set([headOf(SLOW)]);
  const github = githubOf(hidden);
  const running = new Set<string>();
  const spawns: string[] = [];
  const held = gate();
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" }, stateDir: join(temporaryDirectory("claim-wait-sweep-"), "pool"), tickets: { drafts: false, reviewer: "atomic", instance: "pool-a" } });
  const seen = new Map<string, number>();
  const heads = new Map<string, string>();
  const herdr = herdrOf(running);
  const helpers = reviewingHelpers({ session: "tickets", instance: "pool-a", heads, seen, run: herdr, runAsync: async (arguments_) => herdr(arguments_), codeHost: () => github.host, clones: settings.clones });
  const port = atomicReviewerPort(helpers, {
    reviewDiff: answeredReviewDiff().reviewDiff, mint: async () => null, now: () => NOW, sleep: () => held.promise,
    checkout: async ({ pr }) => ({ path: `/work/pr-${pr}`, head: headOf(Number(pr)) }),
    spawn: async (order) => {
      spawns.push(order.session);
      running.add(order.session);
      return { label: order.session, workspace: `w-${order.session}`, profile: { kind: "codex", model: "m", effort: "e" } };
    },
  });
  const pool = newPoolContext({ get: () => emptyQueue(1), set: () => {} }, { settings, source: createFakeTracker(), codeHost: github.host, ...programStandIns(), hook: { node: "/node", bin: "/tool/src/bin.ts" }, herdr, now: () => NOW, reviewer: reviewerOver(port), reviewerSeen: seen, reviewerHeads: heads, hostView });
  const letGo = (): void => { hidden.clear(); held.resolve(); };
  return { pool, port, spawns, hidden, letGo };
}

/** A promise and the call that resolves it. */
function gate() {
  const { promise, resolve }: PromiseWithResolvers<void> = Promise.withResolvers();
  return { promise, resolve: () => resolve() };
}

/** A GitHub with two green pull requests, whose reads show no status on the heads in `hidden`. */
function githubOf(hidden: Set<string>) {
  const statuses: StatusWrite[] = [];
  const host = createFakeCodeHost();
  for (const number of [SLOW, NEXT]) host.seedPull(REPO, number, { head: headOf(number), settled: true, trust: "inside" });
  host.readReviewClaims = async (_repository, head) => ({
    entries: hidden.has(head) ? [] : statuses.filter(({ sha }) => sha === head).map(({ description }, id) => ({ id, description, created: NOW })),
  });
  host.writeReviewClaim = async ({ head, description }) => { statuses.push({ sha: head, description }); return null; };
  for (const other of ["a11ign/control", "a11ign/plugin", "a11ign/nbl-ui-netbox"]) host.seedRepository(other);
  return { host, statuses };
}

/**
 * Turns the loop until `isDone`, or fails after many turns, saying `what` was expected.
 * @param isDone the condition the loop waits for
 * @param what what was expected, when the loop runs out of turns
 */
async function until(isDone: UntilCondition, what: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && !isDone()) await turn();
  assert.ok(isDone(), what);
}

/** `sweep`, and whether it has settled. */
function watched(sweep: Promise<void>) {
  const state = { settled: false, done: sweep };
  const settle = (): void => { state.settled = true; };
  void sweep.then(settle, settle);
  return state;
}

const SWEEPS = {
  "the sweep of open pull requests": reviewNewHeads,
  "the sweep of green heads": startGreenReviewers,
  "the look at the green heads a delivery names": (pool: Parameters<typeof reviewNewHeads>[0]) => startGreenReviewersOf(pool, [urlOf(SLOW), urlOf(NEXT)]),
};

for (const [name, sweep] of Object.entries(SWEEPS)) {
  test(`HEY-337: ${name} starts the next pull request's reviewer while a claim waits, and settles only after the first`, async () => {
    const { pool, spawns, letGo } = await slowClaimPool();
    const running = watched(sweep(pool));
    await until(() => spawns.length > 0, "the second pull request's reviewer starts before the wait ends");
    for (let turns = 0; turns < 50; turns += 1) await turn();
    assert.deepEqual(spawns, [`reviewer-${NEXT}`]);
    assert.equal(running.settled, false, "the look left behind is still waiting, so the sweep is");
    letGo();
    await running.done;
    assert.deepEqual(spawns, [`reviewer-${NEXT}`, `reviewer-${SLOW}`], "one reviewer each");
  });
}

/** A host with `free` GB over its floor, sampled after every claim this pool makes, with something under way. */
const hostAfterClaims = (free: number): HostView => ({
  sample: hostSample({ at: NOW + 1, availableBytes: free * GB + FLOOR }), state: { state: "calm", why: "nothing stalls", quiet: 0 }, peaks: {},
  ledger: [{ id: "l", unit: null, name: "shell", jobs: 0, memoryBytes: 0, pid: 1, at: 0, baselineBytes: 0 }],
});

test("HEY-337: a reviewer whose claim waits keeps its room on the host, so the next is not admitted into it", async () => {
  const { pool, spawns, letGo } = await slowClaimPool({ hostView: () => hostAfterClaims(ROOM_FOR_ONE) });
  const running = watched(reviewNewHeads(pool));
  await until(() => pool.fit.waits.size === 1, "the second pull request is asked about while the first waits");
  letGo();
  await running.done;
  assert.deepEqual(spawns, [`reviewer-${SLOW}`], "one fits");
});

/** A finished run NBF-1 with one round left, holding two blocked pull requests that are both answered, over a reviewer whose re-review of the first waits for its claim until `held` opens. */
async function twoAnsweredPulls() {
  await loadReviewerGate();
  const made = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, now: () => NOW });
  const host = createFakeCodeHost("worker-bot");
  const urls = [SLOW, NEXT].map((number) => host.seedPull(REPO, number, { head: headOf(number), body: "Closes NBF-1\n", settled: true, trust: "inside" }).url);
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const held = gate();
  const waiting = { on: false };
  const start: typeof reviewer.start = async (ref, brief, how) => {
    if (waiting.on && ref.pr === urls[0]) { how?.claimWaits?.(); await held.promise; }
    return reviewer.start(ref, brief, how);
  };
  const queue = made.store.get();
  const outcome = { kind: "ready-pr", prs: urls.map((url) => ({ repo: "nbl-ui-netbox", url })) } as Outcome;
  made.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 0, rounds: MAX_FEEDBACK_ROUNDS - 1, outcome }] });
  const pool = made.restart({ codeHost: host, reviewer: { ...reviewer, start } });
  await pool.reviewNewHeads();
  for (const url of urls) {
    reviewer.wrote({ pr: url, head: present(host.pullAt(url), "the pull request at the url").head }, null);
    present(host.pullAt(url), "the pull request at the url").reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: present(host.pullAt(url), "the pull request at the url").head, at: NOW + 1 }];
  }
  await pool.reviewNewHeads();
  for (const url of urls) present(host.pullAt(url), "the pull request at the url").replies = [{ author: "worker-bot", at: NOW + 2, url: `${url}#c`, text: "This is not a defect in this diff." }];
  waiting.on = true;
  return { pool, host, reviewer, urls, held, rounds: () => made.store.get().entries[0].rounds };
}

test("HEY-337: two pull requests of one run do not both take its last re-review round while the first claim waits", async () => {
  const { pool, host, reviewer, urls, held, rounds } = await twoAnsweredPulls();
  const unrelated = host.seedPull(REPO, OTHER, { head: headOf(OTHER), settled: true, trust: "inside" }).url;
  const running = watched(pool.reviewNewHeads());
  await until(() => reviewer.started.some(({ pr }) => pr === unrelated), "the sweep goes on past the sibling that waits for the round");
  held.resolve();
  await running.done;
  assert.deepEqual(reviewer.started.slice(2).map(({ pr }) => pr), [unrelated, urls[0]]);
  assert.equal(rounds(), MAX_FEEDBACK_ROUNDS);
});

/** One blocked pull request no run holds, over a reviewer whose next start is refused for its claim once `refuse.next` is set. */
async function refusableReviewer() {
  await loadReviewerGate();
  const made = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, now: () => NOW });
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, SLOW, { head: headOf(SLOW), settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const refuse = { next: false };
  const start: typeof reviewer.start = async (ref, brief, how) => {
    if (!refuse.next) return reviewer.start(ref, brief, how);
    refuse.next = false;
    return { refusal: "its claim could not be made", unclaimed: "not on the head" };
  };
  const context = newPoolContext(made.store, { settings: made.settings, source: createFakeTracker(), codeHost: host, ...programStandIns(), hook: { node: "n", bin: "b" }, reviewer: { ...reviewer, start }, herdr: made.herdr.run, now: () => NOW });
  return { context, host, reviewer, url, refuse, ref: { pr: url, head: headOf(SLOW) } };
}

test("HEY-337: a re-review asked by hand whose claim cannot be made is started by the next sweep, as the log says", async () => {
  const { context, host, reviewer, url, refuse } = await refusableReviewer();
  present(host.pullAt(url), "the pull request at the url").reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: headOf(SLOW), at: NOW }];
  refuse.next = true;
  const lines = await logged(async () => { await rereviewOnAsk({ ctx: context, reviewer: present(context.reviewer, "the reviewer agent of the context"), url, state: present(await host.readReviewState(url), "the review state read for the url") }); });
  assert.match(lines.join(""), /could not be made; the next review sweep tries again/);
  assert.deepEqual(reviewer.started, []);
  await reviewNewHeads(context);
  assert.deepEqual(reviewer.started.map(({ pr }) => pr), [url]);
});

test("HEY-337: a refused fresh reviewer for an ended one is not said to be tried on the next sweep", async () => {
  const { context, reviewer, refuse, ref } = await refusableReviewer();
  await reviewNewHeads(context);
  reviewer.wrote(ref, null);
  refuse.next = true;
  const lines = await logged(() => reviewNewHeads(context));
  assert.match(lines.join(""), /its claim could not be made/);
  assert.doesNotMatch(lines.join(""), /the next review sweep/);
});

test("HEY-337: a second sweep does not stand behind a look whose claim is waiting", async () => {
  const { pool, spawns, letGo } = await slowClaimPool();
  const green = watched(startGreenReviewers(pool));
  await until(() => spawns.length > 0, "the green sweep has left the slow look behind");
  const every = watched(reviewNewHeads(pool));
  await until(() => pool.pullReads.get(urlOf(NEXT))?.reviewing === true, "the full sweep reaches the second pull request");
  letGo();
  await Promise.all([green.done, every.done]);
  assert.deepEqual(spawns, [`reviewer-${NEXT}`, `reviewer-${SLOW}`]);
});

test("HEY-337: a sweep goes on past a pull request another caller is looking at", async () => {
  const { pool, spawns, letGo } = await slowClaimPool();
  const other = gate();
  const look = oneLookAtATime(pool, urlOf(SLOW), () => other.promise);
  const running = watched(reviewNewHeads(pool));
  await until(() => spawns.length > 0, "the next pull request's reviewer starts meanwhile");
  letGo();
  other.resolve();
  await Promise.all([look, running.done]);
  assert.deepEqual(spawns, [`reviewer-${NEXT}`, `reviewer-${SLOW}`]);
});

test("HEY-337: the port says once that it waits, however many waits follow", async () => {
  const { pool, port, hidden, letGo } = await slowClaimPool();
  await pool.codeHost.readReviewState(urlOf(SLOW));
  let said = 0;
  const starting = port.start({ pr: urlOf(SLOW), head: headOf(SLOW) }, undefined, { claimWaits: () => { said += 1; } });
  await until(() => said > 0, "the port says it waits");
  letGo();
  hidden.add(headOf(SLOW));
  const started = await starting;
  assert.ok("refusal" in started);
  assert.equal(said, 1);
});

const fail = (what: string) => async (): Promise<void> => { throw new Error(what); };

/** What the board's log says while `act` runs. */
async function logged(act: LogAct): Promise<string[]> {
  const written: string[] = [];
  await actThenRestore(act, captureStderrInto(written));
  return written;
}

/** Swaps the board's log (stderr) for one that pushes each chunk to `written`, and returns the function that puts it back. */
function captureStderrInto(written: string[]): RestoreLog {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

/** Runs `act`, then `restore`, whether `act` returned or threw. */
async function actThenRestore(act: LogAct, restore: RestoreLog): Promise<void> {
  try {
    await act();
  } finally {
    restore();
  }
}

test("HEY-337: a claim that never shows logs one line with its reason and the next try, and the next sweep starts it once it shows", async () => {
  const { pool, spawns, hidden, letGo } = await slowClaimPool();
  const written = await logged(async () => {
    const running = watched(reviewNewHeads(pool));
    await until(() => spawns.length > 0, "the sweep goes on");
    letGo();
    hidden.add(headOf(SLOW));
    await running.done;
  });
  assert.deepEqual(spawns, [`reviewer-${NEXT}`]);
  const refused = written.filter((line) => line.includes(`its claim at ${headOf(SLOW)} could not be made`));
  assert.equal(refused.length, 1, written.join(""));
  assert.match(refused[0], /read back 5 times\), so none is started; the next review sweep tries again, within 3 minutes/);
  hidden.clear();
  await reviewNewHeads(pool);
  assert.deepEqual(spawns, [`reviewer-${NEXT}`, `reviewer-${SLOW}`]);
});

test("HEY-337: a look left behind that fails is reported once the sweep has waited for the others", async () => {
  const pool = {};
  const held = gate();
  const taken: string[] = [];
  const sweep = watched(goingOnWhileClaimsWait(pool, async (take) => {
    await take("fails", async () => { claimWaitsHeardBy(pool, "fails")?.(); throw new Error("the look failed"); });
    await take("slow", async () => { claimWaitsHeardBy(pool, "slow")?.(); await held.promise; });
    taken.push("after");
  }));
  await until(() => taken.length === 1, "the sweep went past both");
  assert.equal(sweep.settled, false);
  held.resolve();
  await assert.rejects(sweep.done, /the look failed/);
});

test("HEY-337: every failure of a sweep after its first is logged, not lost", async () => {
  const pool = {};
  const lines = await logged(async () => {
    await assert.rejects(goingOnWhileClaimsWait(pool, async (take) => {
      await take("left", async () => { claimWaitsHeardBy(pool, "left")?.(); await turn(); await fail("the look left behind failed")(); });
      await fail("the sweep failed")();
    }), /the sweep failed/);
  });
  assert.match(lines.join(""), /also failed: the look left behind failed/);
});

test("HEY-337: the log's next try is on the server's feedback cadence", () => {
  assert.equal(REVIEW_SWEEP_MS, FEEDBACK_MS);
});
