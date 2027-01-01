/** module: HEY-406 -- arming a pull request wrote a Decisions entry that the next sweep read as a person's: a decisions round started and the pull request was taken out of the merge queue it had just been put into */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { mcpRoutes } from "../board-routes/mcp-routes.ts";
import { recordDecision } from "../decisions/decision-route.ts";
import { DECISIONS_ROUND_FILE } from "../decisions/decisions-files.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { settleDecision } from "../pool/standoff/pool-deciding.ts";
import { APP_LOGIN, clock, HEAD, MINUTE, PLANNER, REPO, settled, standoffRun, trackerWith } from "../pool/standoff/pool-standoff-fixture.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { reviewRound, talkRound } from "../queue/queue-entries-and-outcomes/resumed-rounds.ts";
import { logOf } from "../queue/run-log.ts";
import type { Board } from "../server/board-types.types.ts";
import { mcpDependenciesOf } from "../server/route-dependencies.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { descriptionHash, ticketReadOf } from "../ticket-source/ticket-read.ts";
import { BRIEF_FILE } from "../worker-files/worker-files.ts";
import type { DecisionsRoundFile, RoundReadout } from "./board-records-ask-nothing.types.ts";

const KEY = "NBF-1";
const DESCRIPTION = "## Why\n\nScore it.";
const APPROVAL = `**Review of #1 at \`${HEAD}\`, by reviewer-1: convinced (CI run 41)**\n\nReasons.\n`;

const greenRecord = (): Partial<PullRecord> => ({
  merge: { mergeable: "mergeable", mergeState: "CLEAN", reviewDecision: "approved", armed: false, queued: false, queuePosition: null },
  reviews: [{ author: APP_LOGIN, state: "APPROVED", at: "2026-12-25T16:00:00Z", commit: HEAD, body: "ok", url: "r1" }],
  checks: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", required: true, detailsUrl: null }], labels: [],
});

/** A finished run whose pull request is approved and green, over the board's MCP routes, with no free slot, so a queued round waits to be seen. */
async function approvedRun() {
  const tracker = trackerWith(DESCRIPTION);
  const run = await standoffRun({ first: { state: "APPROVED", body: APPROVAL }, login: APP_LOGIN, descriptions: { [KEY]: DESCRIPTION }, tracker });
  const queue = run.fixture.store.get();
  run.fixture.store.set({ ...queue, paused: true, entries: [{ ...queue.entries[0], briefedAgainst: ticketReadOf({ description: DESCRIPTION }, clock.ms) }] });
  run.pull.record = greenRecord();
  const board = { deps: { codeHost: run.host, settings: run.fixture.settings, repositories: async () => [REPO] }, paths: {}, source: tracker, now: () => clock.ms, store: run.fixture.store, settings: run.fixture.settings, pool: {}, wake: () => {} };
  const dependencies = mcpDependenciesOf(board as unknown as Board);
  const send = async (operation: "arm" | "disarm", body: Record<string, unknown>): Promise<void> => {
    const path = `/api/pulls/${operation}`;
    const [status, answer] = present(await mcpRoutes(dependencies, { method: "POST", path, body: { pull: run.url, confirm: true, ...body } }), "the answer to the arm or disarm request");
    assert.equal(status, 200, JSON.stringify(answer));
  };
  const description = async (): Promise<string> => {
    const ticket = await tracker.read(KEY);
    return present(ticket, "the tracker ticket read for the key").description;
  };
  return { ...run, tracker, description, arm: () => send("arm", { key: KEY }), disarm: (why: string) => send("disarm", { why }) };
}

type Run = Awaited<ReturnType<typeof approvedRun>>;

/** Several passes of the board of `run`, each as {@link onePass}. */
async function sweeps(run: Run): Promise<void> {
  for (let pass = 0; pass < 3; pass += 1) await onePass(run);
}

/** One pass of the board of `run`: the tracker read, the watch and the pass that keeps the holds. */
async function onePass(run: Run): Promise<void> {
  clock.ms += MINUTE;
  await run.pool.refreshTracker();
  await run.pool.watchFeedback();
  await settled();
  await run.pool.tick();
  await poolWorkSettled();
}

/** `run` armed, and its entry then changed by `over`: the states an arm can find a run in later. */
async function armedAs(run: Run, over: Partial<Entry>): Promise<void> {
  await run.arm();
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), ...over }] });
}

function assertLeftAlone(run: Run): void {
  assert.equal(run.entry().phase, "finished", "no round is queued");
  assert.equal(run.entry().decisionsPending, undefined);
  assert.equal(run.host.queues.held.has(run.url), false, "nothing takes it out of the queue");
}

const roundsQueued = (run: Run): number => logOf(run.fixture.store.get(), KEY).filter((event) => event.kind === "requeued").length;

/** A person records `text` on the ticket of `run`, as `add_decision` does, under the same heading as the board's own entry of the same day. */
async function personDecides(run: Run, text: string): Promise<void> {
  const [status] = await recordDecision({ source: run.tracker, now: () => clock.ms }, KEY, { text });
  assert.equal(status, 200);
}

/** Starts the queued round of `run` and reads the brief and the mark its worker is given. */
async function startRound(run: Run): Promise<RoundReadout> {
  run.fixture.store.set({ ...run.fixture.store.get(), max: 1, paused: false });
  await run.pool.tick();
  await settled();
  const directory = ticketDirectory(run.fixture.settings, KEY);
  const { added } = JSON.parse(readFileSync(join(directory, DECISIONS_ROUND_FILE), "utf8")) as DecisionsRoundFile;
  return { brief: readFileSync(join(directory, BRIEF_FILE), "utf8"), added };
}

test("HEY-406: an approved, green pull request that is armed stays queued, and no round starts", async () => {
  const run = await approvedRun();
  await run.arm();
  await sweeps(run);
  assertLeftAlone(run);
  assert.match(await run.description(), /\*\*Decision:\*\* Arm /, "the line stays in the ticket for people");
});

test("HEY-406: the line is still the board's when the tracker writes its address back as a link", async () => {
  const run = await approvedRun();
  await run.arm();
  const description = await run.description();
  await run.tracker.updateTicketText(KEY, { description: description.replace(run.url, () => `[${run.url}](<${run.url}>)`) });
  await sweeps(run);
  assertLeftAlone(run);
});

test("HEY-406: a disarm whose reason runs over two lines starts no round, and its own hold stays", async () => {
  const run = await approvedRun();
  run.pull.record = { ...greenRecord(), merge: { ...present(greenRecord().merge, "the merge state of the green record"), armed: true, queued: true } };
  await run.disarm("The release is being cut.\nArm it again after.");
  await sweeps(run);
  assert.equal(run.entry().phase, "finished");
  assert.equal(run.entry().decisionsPending, undefined);
  assert.equal(run.host.queues.held.has(run.url), true);
  assert.match(await run.description(), /Arm it again after\./);
});

for (const [when, between] of [["a sweep later", sweeps], ["before the next sweep, under the same heading", async () => {}]] as const) {
  test(`HEY-406: a person's decision recorded after the arm, ${when}, starts one round that names it and not the arm`, async () => {
    const run = await approvedRun();
    await run.arm();
    await between(run);
    await personDecides(run, "Rename the flag.");
    await sweeps(run);
    assert.equal(run.entry().phase, "queued");
    const { brief, added } = await startRound(run);
    assert.deepEqual(added.filter((line) => line.includes("**Decision:**")), ["* **Decision:** Rename the flag."]);
    const changed = brief.slice(brief.indexOf("## The ticket's Decisions changed"), brief.indexOf("## The ticket\n"));
    assert.match(changed, /Rename the flag\./);
    assert.doesNotMatch(changed, /Arm https/);
  });
}

test("HEY-406: a person's decision that begins with Arm still counts", async () => {
  const run = await approvedRun();
  await run.arm();
  await personDecides(run, "Arm the retry path too.");
  await sweeps(run);
  assert.equal(run.entry().phase, "queued");
  assert.equal(run.entry().decisions, true);
});

test("HEY-406: a sweep that runs before the tracker's write has ended starts no round", async () => {
  const run = await approvedRun();
  const write = run.tracker.updateTicketText.bind(run.tracker);
  run.tracker.updateTicketText = async (key, text) => {
    await write(key, text);
    await sweeps(run);
  };
  await run.arm();
  assertLeftAlone(run);
});

test("HEY-406: the record stays with the run through a review round and a talk session", async () => {
  const run = await approvedRun();
  await run.arm();
  for (const carried of [reviewRound(run.entry(), run.entry().review ?? [], clock.ms), talkRound(run.entry(), clock.ms)]) assert.deepEqual(carried.boardRecords, run.entry().boardRecords);
  assert.equal(run.entry().boardRecords?.length, 1);
  assert.equal(roundsQueued(run), 0);
});

test("HEY-406: a live worker is not prompted for the board's own entry, and the change it is told of for a person's leaves that entry out", async () => {
  const run = await approvedRun();
  await armedAs(run, { phase: "running", workspace: "w1", pane: "w1:p1" });
  const directory = ticketDirectory(run.fixture.settings, KEY);
  mkdirSync(directory, { recursive: true });
  await run.pool.refreshTracker();
  assert.equal(run.entry().ticketChanges, undefined);
  await personDecides(run, "Rename the flag.");
  await run.pool.refreshTracker();
  await settled();
  const [told] = readFileSync(join(directory, "ticket-changed-1.md"), "utf8").split("## The description now", 1);
  assert.match(told, /Rename the flag\./);
  assert.doesNotMatch(told, /Arm https/);
});

test("HEY-406: a queued run held on another ticket is not let go for the board's own entry", async () => {
  const run = await approvedRun();
  await armedAs(run, { phase: "queued", stoppedForBlocker: { at: clock.ms, keys: ["NBF-9"], others: [] } });
  await run.pool.refreshTracker();
  assert.deepEqual(run.entry().stoppedForBlocker?.keys, ["NBF-9"]);
});

test("HEY-406: the deciding agent's decision starts no round when the only text the run was not briefed with is the board's own entry", async () => {
  const run = await approvedRun();
  await armedAs(run, { standoff: { url: run.url, head: HEAD, review: "blocked", reasons: "blocked", reply: "no", decisions: null, stage: "planner" } });
  const context = { source: run.tracker, now: () => clock.ms, store: run.fixture.store, pullReads: new Map() } as unknown as PoolContext;
  await settleDecision(context, run.entry(), { decision: "upheld", reason: "the worker is right" });
  assert.equal(run.entry().briefedAgainst?.description, await run.description(), "the run's briefing moved on to the decision");
});

test("HEY-406: a stamped plan is not marked stale for the board's own entry", async () => {
  const stamp = { updatedAt: null, hash: descriptionHash(DESCRIPTION), files: [], description: DESCRIPTION };
  const tracker = trackerWith(`${DESCRIPTION}\n\n## Decisions (the chairman, 2026-12-25)\n\n* **Decision:** Arm it.\n`);
  const fixture = poolFixture({ keys: [KEY], tickets: { drafts: false, ...PLANNER }, now: () => clock.ms, descriptions: { [KEY]: DESCRIPTION }, source: tracker });
  const queue = fixture.store.get();
  const stamped = { ...queue.entries[0], phase: "queued", plannedAgainst: stamp } as unknown as Entry;
  const pool = fixture.restart({ codeHost: createFakeCodeHost("worker-bot") });
  fixture.store.set({ ...queue, paused: true, entries: [{ ...stamped, boardRecords: ["Arm it."] }] });
  await pool.refreshTracker();
  assert.equal(fixture.store.get().entries[0].ticketChange, undefined);
  fixture.store.set({ ...queue, paused: true, entries: [stamped] });
  await pool.refreshTracker();
  assert.ok(fixture.store.get().entries[0].ticketChange, "without the record the same entry marks it");
});
