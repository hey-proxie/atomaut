/** HEY-690: while an organisation's line is long, no new ticket of it starts, and everything else does */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import type { HostView } from "../host-pressure/admission.types.ts";
import { fitGate } from "../host-pressure/pool-fit.ts";
import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../queue/run-log.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { lineAt, MIN } from "./line.test.support.ts";
import type { GatedOptions } from "./line.test.support.types.ts";
import { refreshLine } from "./live.ts";
import { afterReading, judged, writeGithubLine } from "./state.ts";

const NOW = 1000 * MIN;
const HELD = "a11ign/one";
const FREE = "hey/other";
const pull = (number: number) => ({ repo: HELD, url: `https://github.com/${HELD}/pull/${number}` });

/** One pass of a pool as {@link gated} makes it of `keys` and `options`. */
async function passOf(keys: readonly string[], options?: GatedOptions) {
  const run = await gated(keys, options);
  return run.pass();
}

/**
 * A pool of `keys`, each in the repository `one`, over a state file that says what was read of its organisation: the `waited` minutes and the `openPulls`. Its host file holds `tickets`, it has `max` slots, and `hostView` is what it sees of the host, if anything.
 */
async function gated(keys: readonly string[], { waited = [20, 20], openPulls, tickets = {}, max = 10, hostView }: GatedOptions = {}) {
  const made = poolFixture({ keys, max, clones: { one: "/repos/one", other: "/repos/other" }, now: () => NOW });
  const hostFile = join(temporaryDirectory("host-file-"), "host.json");
  writeFileSync(hostFile, JSON.stringify({ tickets }));
  const organisation = judged(afterReading(undefined, lineAt(NOW, waited, { openPulls }), NOW), 15);
  await writeGithubLine(made.settings.stateDir, { organisations: { a11ign: organisation }, repositories: { one: HELD, other: FREE }, minutes: 15 });
  const change = (key: string, fields: Partial<Entry>) => {
    const queue = made.store.get();
    made.store.set({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key ? { ...entry, ...fields } as Entry : entry)) });
  };
  for (const key of keys) change(key, { plannedRepo: "one", blockers: [], blockersReadAt: NOW, paths: [`one:${key}`] });
  const context = newPoolContext(made.store, { settings: made.settings, source: { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] }, codeHost: createFakeCodeHost(), reviewer: createFakeReviewer(),
    ...programStandIns(), hook: { node: "n", bin: "b" }, herdr: made.herdr.run, hostFile, hostView, now: () => NOW });
  await refreshLine(context);
  const pass = () => {
    const gate = fitGate(context);
    const started = nextStarts(made.store.get(), { load: 1, cores: 16, now: NOW, fits: gate.fits }).map((entry) => entry.ticket.key);
    return { started, waits: gate.waiting };
  };
  return { ...made, change, pass };
}

test("HEY-690: a first start waits with the figures and what ends the wait, marked as no pressure of the host", async () => {
  const { started, waits } = await passOf(["NBF-1"]);
  assert.deepEqual(started, []);
  assert.deepEqual(waits.get("NBF-1"), { wait: "Waits for GitHub: a11ign has 2 jobs waiting, the longest for 20 min. It starts once jobs wait under 5 min.", brief: "GitHub a11ign: 2 jobs waiting", givesWay: true });
});

testEach("HEY-690: while the line is long", [
  { name: "a start after planning waits", fields: { planned: true } as unknown as Partial<Entry>, isStarted: false },
  { name: "the next step of a plan waits", fields: { steps: [{}] as never } as unknown as Partial<Entry>, isStarted: false },
  { name: "a round on an open pull request goes on", fields: { review: [pull(1)] as never } as unknown as Partial<Entry>, isStarted: true },
  { name: "a decision round goes on", fields: { review: [pull(1)] as never, decisions: true } as unknown as Partial<Entry>, isStarted: true },
  { name: "an interrupted run goes on", fields: { interruptedAt: 0, queuedAt: 0 } as unknown as Partial<Entry>, isStarted: true },
  { name: "a talk session goes on", fields: { talk: true } as unknown as Partial<Entry>, isStarted: true },
  { name: "a planning run goes on", fields: { plan: { model: "opus", effort: "max" } as never } as unknown as Partial<Entry>, isStarted: true },
  { name: "the planner's round for a wait cycle goes on", fields: { cycleRound: { id: "c", sentence: "s", edges: [], before: {} } as never } as unknown as Partial<Entry>, isStarted: true },
  { name: "a run stopped behind a ticket it waited for goes on", fields: { stoppedForBlocker: { at: 0 } as never } as unknown as Partial<Entry>, isStarted: true },
  { name: "a run stopped for an update goes on", fields: { stoppedForUpdate: { at: 0 } as never } as unknown as Partial<Entry>, isStarted: true },
  { name: "a run held at an expired login goes on", fields: { stoppedForLogin: { at: 0 } } as unknown as Partial<Entry>, isStarted: true },
  { name: "a ticket of another organisation goes on", fields: { plannedRepo: "other", paths: ["other:a.ts"] } as unknown as Partial<Entry>, isStarted: true },
  { name: "a ticket whose repository is not known goes on", fields: { plannedRepo: undefined, paths: ["a.ts"] } as unknown as Partial<Entry>, isStarted: true },
], async ({ fields, isStarted }) => {
  const run = await gated(["NBF-1"]);
  run.change("NBF-1", fields);
  assert.equal(run.pass().waits.has("NBF-1"), !isStarted);
});

test("HEY-690: a ticket that only names its repository in its description is held too", async () => {
  const run = await gated(["NBF-1"]);
  const { ticket } = run.entry("NBF-1");
  run.change("NBF-1", { plannedRepo: undefined, paths: ["a.ts"], ticket: { ...ticket, description: "**Repository:** one" } });
  assert.equal(run.pass().waits.has("NBF-1"), true);
});

test("HEY-690: another organisation's ticket takes the slot a held one leaves", async () => {
  const run = await gated(["NBF-1", "NBF-2"], { max: 1 });
  run.change("NBF-2", { plannedRepo: "other", paths: ["other:NBF-2"] });
  assert.deepEqual(run.pass().started, ["NBF-2"]);
});

test("HEY-690: a short line holds nothing, and a threshold of 0 ends a hold at once", async () => {
  const shortLine = await passOf(["NBF-1"], { waited: [2, 2] });
  assert.deepEqual(shortLine.started, ["NBF-1"]);
  const noThreshold = await passOf(["NBF-1"], { tickets: { githubLineMinutes: 0 } });
  assert.deepEqual(noThreshold.started, ["NBF-1"]);
});

test("HEY-690: a board that has just started keeps the wait on the held card, starts no pane for it, and reports no pressure", async () => {
  const run = await gated(["NBF-1"]);
  await run.pool.reconcile();
  await run.pool.tick();
  assert.equal(run.entry("NBF-1").phase, "queued");
  assert.match(run.entry("NBF-1").fitWait?.wait ?? "", /^Waits for GitHub: /);
  assert.deepEqual(run.pool.heldForFit(), []);
  assert.equal(run.herdr.calls.filter((arguments_) => arguments_.includes("create")).length, 0);
});

const OPEN = { [HELD]: { count: 2, urls: [pull(1).url, pull(2).url] } };
const LIMITED = { waited: [1, 1], openPulls: OPEN, tickets: { openPullLimits: { "A11ign/One": 3 } } };

test("HEY-690: with no limit set nothing is limited", async () => {
  const unlimited = await passOf(["NBF-1", "NBF-2", "NBF-3"], { waited: [1, 1], openPulls: { [HELD]: { count: 90, urls: [] } } });
  assert.deepEqual(unlimited.started, ["NBF-1", "NBF-2", "NBF-3"]);
});

test("HEY-690: two tickets in one pass do not pass the limit together", async () => {
  const { started, waits } = await passOf(["NBF-1", "NBF-2"], LIMITED);
  assert.deepEqual(started, ["NBF-1"]);
  assert.deepEqual(waits.get("NBF-2"), { wait: "Waits for an open pull request to close: a11ign/one has 3 and its limit is 3.", brief: "a11ign/one: 3 open pull requests, limit 3", givesWay: true });
});

testEach("HEY-690: at the limit's edge", [
  { name: "a live run that has opened none counts", fields: { phase: "running" } as unknown as Partial<Entry>, isStarted: false },
  { name: "a live planning run does not", fields: { phase: "running", plan: { model: "opus", effort: "max" } as never } as unknown as Partial<Entry>, isStarted: true },
  { name: "a live talk session does not", fields: { phase: "running", talk: true } as unknown as Partial<Entry>, isStarted: true },
  { name: "a run whose pull request the reading lists is not counted twice", fields: { phase: "ready-to-merge", outcome: { kind: "ready-pr", prs: [pull(2)] } as never } as unknown as Partial<Entry>, isStarted: true },
  { name: "a pull request opened since the reading counts", fields: { phase: "ready-to-merge", outcome: { kind: "ready-pr", prs: [pull(3)] } as never } as unknown as Partial<Entry>, isStarted: false },
  { name: "a merged one does not", fields: { phase: "done" as never, outcome: { kind: "ready-pr", prs: [pull(3)] } as never, pullStates: { [pull(3).url]: "merged" } } as unknown as Partial<Entry>, isStarted: true },
], async ({ fields, isStarted }) => {
  const run = await gated(["NBF-1", "NBF-2"], LIMITED);
  run.change("NBF-1", fields);
  assert.equal(run.pass().started.includes("NBF-2"), isStarted);
});

test("HEY-690: at the limit a round on an open pull request still starts", async () => {
  const run = await gated(["NBF-1"], { ...LIMITED, tickets: { openPullLimits: { [HELD]: 1 } } });
  run.change("NBF-1", { review: [pull(1)] as never });
  assert.deepEqual(run.pass().started, ["NBF-1"]);
});

const ROOMY: HostView = { sample: hostSample({ at: NOW, availableBytes: 64 * GB + FLOOR }), state: { state: "calm", why: "nothing stalls", quiet: 0 }, ledger: [], peaks: {} };

test("HEY-690: a filled run does not give way to a person's ticket that is held for GitHub", async () => {
  const run = await gated(["F-1", "P-1"], { hostView: () => ROOMY });
  run.store.set(logEvent(run.store.get(), "F-1", { at: 1, body: { kind: "queued", model: "sonnet", effort: "high", planFirst: false, by: "board", reason: "idle-fill" } }));
  run.change("F-1", { plannedRepo: "other", paths: ["other:F-1"] });
  const { started, waits } = run.pass();
  assert.deepEqual(started, ["F-1"]);
  assert.match(waits.get("P-1")?.wait ?? "", /^Waits for GitHub: /);
});
