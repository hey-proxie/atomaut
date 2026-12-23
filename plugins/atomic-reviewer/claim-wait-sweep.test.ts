// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a fake code host holds two pull requests and their statuses; herdr, the spawn, the checkout and the wait are injected, and nothing is spawned
/**
 * HEY-337: a sweep goes on while a claim waits to be read back. The pool is core's and the port is the plugin's real one; GitHub hides the claim on one head from its reads for as long as the test says, and the port's wait ends only when the test lets it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { setImmediate as turn } from "node:timers/promises";
import { tmpDir } from "../../src/lib/tmp-fixture.ts";
import { REPO } from "../../src/project-identity.ts";
import { loadReviewerGate } from "../../src/ticket-mode/reviewer-port.ts";
import { newPoolContext } from "../../src/ticket-mode/pool-context.ts";
import { reviewNewHeads, startGreenReviewers, startGreenReviewersOf } from "../../src/ticket-mode/pool-reviewers.ts";
import { claimWaitsHeardBy, goingOnWhileClaimsWait, REVIEW_SWEEP_MS } from "../../src/ticket-mode/claim-retry.ts";
import { FEEDBACK_MS } from "../../src/ticket-mode/server.ts";
import { parseTicketSettings } from "../../src/ticket-mode/settings.ts";
import { emptyQueue } from "../../src/ticket-mode/queue.ts";
import { createFakeTracker } from "../../src/plugins/fakes/tracker.ts";
import { createFakeCodeHost } from "../../src/plugins/fakes/code-host.ts";
import { reviewerOver } from "../../src/plugins/fakes/reviewer.ts";
import { reviewingHelpers } from "../../src/plugins/reviewing-helpers.ts";
import { atomicReviewerPort } from "./port.ts";
import { answeredReviewDiff } from "./review-diff.test.support.ts";

const urlOf = (number: number): string => `https://github.com/${REPO}/pull/${number}`;
/** The pull request whose claim is hidden, first in every sweep, and the one after it. */
const SLOW = 7;
const NEXT = 8;
const headOf = (number: number): string => `h${number}`;
const NOW = Date.UTC(2026, 11, 23, 9);

/** A herdr that lists each label in `running` as a working agent. */
const herdrOf = (running: Set<string>) => (args: string[]): string => {
  const listed = [...running].map((label) => ({ label, workspace_id: `w-${label}`, agent_status: "working", name: null, agent_session: { value: `session-${label}` } }));
  if (args.includes("list")) return JSON.stringify({ result: { agents: listed, workspaces: listed } });
  return JSON.stringify({ type: "ok" });
};

/** One pool over the real port, with the claim on `SLOW`'s head hidden and the port's waits held until `letGo`. */
async function slowClaimPool() {
  await loadReviewerGate();
  const hidden = new Set([headOf(SLOW)]);
  const github = githubOf(hidden);
  const running = new Set<string>();
  const spawns: string[] = [];
  const held = gate();
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" }, stateDir: join(tmpDir("claim-wait-sweep-"), "pool"), tickets: { drafts: false, reviewer: "atomic", instance: "pool-a" } });
  const seen = new Map<string, number>();
  const heads = new Map<string, string>();
  const herdr = herdrOf(running);
  const helpers = reviewingHelpers({ session: "tickets", instance: "pool-a", heads, seen, run: herdr, runAsync: async (args) => herdr(args), codeHost: () => github.host, clones: settings.clones });
  const port = atomicReviewerPort(helpers, {
    reviewDiff: answeredReviewDiff().reviewDiff, mint: async () => null, now: () => NOW, sleep: () => held.promise,
    checkout: async ({ pr }) => ({ path: `/work/pr-${pr}`, head: headOf(Number(pr)) }),
    spawn: async (order) => {
      spawns.push(order.session);
      running.add(order.session);
      return { label: order.session, workspace: `w-${order.session}`, profile: { kind: "codex", model: "m", effort: "e" } };
    },
  });
  const pool = newPoolContext({ get: () => emptyQueue(1), set: () => {} }, { settings, source: createFakeTracker(), codeHost: github.host, hook: { node: "/node", bin: "/tool/src/bin.ts" }, herdr, now: () => NOW, reviewer: reviewerOver(port), reviewerSeen: seen, reviewerHeads: heads });
  const letGo = (): void => { hidden.clear(); held.resolve(); };
  return { pool, port, spawns, hidden, letGo };
}

/** A promise and the call that resolves it. */
function gate() {
  let resolve = (): void => {};
  const promise = new Promise<void>((done) => { resolve = () => done(); });
  return { promise, resolve };
}

/** A GitHub with two green pull requests, whose reads show no status on the heads in `hidden`. */
function githubOf(hidden: Set<string>) {
  const statuses: { sha: string; description: string }[] = [];
  const host = createFakeCodeHost();
  for (const number of [SLOW, NEXT]) host.seedPull(REPO, number, { head: headOf(number), settled: true, trust: "inside" });
  host.readReviewClaims = async (_repository, head) => ({
    entries: hidden.has(head) ? [] : statuses.filter(({ sha }) => sha === head).map(({ description }, id) => ({ id, description, created: NOW })),
  });
  host.writeReviewClaim = async ({ head, description }) => { statuses.push({ sha: head, description }); return null; };
  for (const other of ["a11ign/control", "a11ign/plugin", "a11ign/nbl-ui-netbox"]) host.seedRepository(other);
  return { host, statuses };
}

/** Turns the loop until `done`, or fails after many turns, saying `what` was expected. */
async function until(done: () => boolean, what: string): Promise<void> {
  for (let turns = 0; turns < 1_000 && !done(); turns += 1) await turn();
  assert.ok(done(), what);
}

/** `sweep`, and whether it has settled. */
function watched(sweep: Promise<void>) {
  const state = { settled: false, done: sweep };
  const settle = (): void => { state.settled = true; };
  sweep.then(settle, settle);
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

/** What the board's log says while `act` runs. */
async function logged(act: () => Promise<void>): Promise<string[]> {
  const written: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
  await act().finally(() => { process.stderr.write = write; });
  return written;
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

test("HEY-337: the log's next try is on the server's feedback cadence", () => {
  assert.equal(REVIEW_SWEEP_MS, FEEDBACK_MS);
});
