// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is made in memory over a fake tracker; nothing listens
/**
 * HEY-161: POST /api/writer takes an optional `agent`, which marks the request as an agent's: it is held by the daily cap and a full tracker, stamped on the queued run, and answered with the new run's id
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { testEach } from "../../lib/test-each.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { EMPTY_LEDGER, saveLedger, withFiled } from "../board-filing/ledger.ts";
import { queueWriter } from "../queue-store/queue.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import { loadUpkeep, saveUpkeep } from "../tracker-upkeep/state.ts";

const KEY = "a".repeat(48);
const NOW = Date.UTC(2026, 11, 17, 12);

/** A board with a writer, a daily cap of `dailyCap`, and a pool that only counts how often it is woken. */
function writerBoard(dailyCap = 3) {
  const directory = temporaryDirectory("writer-agent-route-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets: { port: 4747, filing: { dailyCap }, writer: { run: "Run the skill for: {request}, in {dir}." } } });
  const ticks: string[] = [];
  const pool = { held: () => null, tick: async () => { ticks.push("tick"); }, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, reviewNewHeads: () => {} };
  const made = createBoard({ settings, source: createFakeTracker([]), codeHost: createFakeCodeHost(), key: KEY, queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), pool: pool as never, now: () => NOW });
  const filedToday = (count: number): void => {
    let each: typeof EMPTY_LEDGER = EMPTY_LEDGER;
    for (let index = 0; index < count; index += 1) each = withFiled(each, `found:K-${index}:x`, { key: `K-${index}`, now: NOW, counted: true });
    saveLedger(directory, each);
  };
  const trackerHolds = (active: number): void => saveUpkeep(directory, { countedAt: NOW, active, limit: 250, archivedAt: null });
  const trackerFull = (): void => trackerHolds(240);
  return { ...made, ticks, dir: directory, filedToday, trackerHolds, trackerFull, writers: () => made.store.get().writers ?? [] };
}

type Served = ReturnType<typeof writerBoard>;
const post = async (served: Served, body: Record<string, unknown>) => (await served.api("POST", "/api/writer", { body })) as [number, any];

test("HEY-161: a request with agent is queued stamped with who asked, quick and auto placed, and the answer carries the id of the run it made", async () => {
  const served = writerBoard();
  await post(served, { request: "an older request by a person" });
  const [status, answer] = await post(served, { request: "Add a retry button", agent: "mcp" });
  assert.equal(status, 200);
  const made = served.writers().find(({ request }) => request === "Add a retry button");
  assert.ok(made);
  assert.deepEqual([made.agent, made.mode, made.placement, made.form], ["mcp", "quick", "auto", {}]);
  assert.equal(answer.id, made.id, "the new run's id, not the first of the list");
  assert.equal(answer.runs.length, 2);
  assert.notEqual(answer.id, answer.runs[0].id);
  assert.deepEqual(served.ticks, ["tick", "tick"], "the pool is woken for each");
});

test("HEY-161: a person's request answers its id too, and carries no agent", async () => {
  const served = writerBoard();
  const [, answer] = await post(served, { request: "by a person" });
  assert.equal(answer.id, served.writers()[0].id);
  assert.equal(served.writers()[0].agent, undefined);
});

test("HEY-161: at the daily cap a request with agent is answered 429 with the hold's sentence, and nothing is queued", async () => {
  const served = writerBoard(3);
  served.filedToday(3);
  assert.deepEqual(await post(served, { request: "a", agent: "mcp" }), [429, { error: "held by the daily cap of 3 agent-filed tickets" }]);
  assert.deepEqual(served.writers(), []);
  assert.deepEqual(served.ticks, [], "and the pool is not woken");
});

test("HEY-161: agent requests queued today count with the tickets filed, before the filing pass has recorded them", async () => {
  const served = writerBoard(3);
  served.filedToday(1);
  const statuses = [];
  for (const request of ["one", "two", "three"]) {
    const [status] = await post(served, { request, agent: "mcp" });
    statuses.push(status);
  }
  assert.deepEqual(statuses, [200, 200, 429], "1 filed + 2 queued is 3 of 3");
  assert.equal(served.writers().length, 2);
});

test("HEY-161: a request dismissed before the filing pass runs still counts against the day", async () => {
  const served = writerBoard(2);
  await post(served, { request: "one", agent: "mcp" });
  await post(served, { request: "two", agent: "mcp" });
  served.store.set({ ...served.store.get(), writers: [] });
  assert.deepEqual(await post(served, { request: "three", agent: "mcp" }), [429, { error: "held by the daily cap of 2 agent-filed tickets" }]);
  assert.deepEqual(served.writers(), []);
});

test("HEY-161: a damaged log of agent requests does not let the cap fail open", async () => {
  const served = writerBoard(2);
  appendFileSync(join(served.dir, "agent-requests.jsonl"), "{ \"id\": \"w1\", \"at\": 17\n{ not json\n");
  assert.deepEqual(await post(served, { request: "a", agent: "mcp" }), [429, { error: "held by the daily cap of 2 agent-filed tickets" }]);
  assert.deepEqual(served.writers(), []);
});

test("HEY-161: with no filing room a request with agent is answered 429, and nothing is queued", async () => {
  const served = writerBoard();
  served.trackerFull();
  assert.deepEqual(await post(served, { request: "a", agent: "mcp" }), [429, { error: "held because the tracker is near or at its issue limit" }]);
  assert.deepEqual(served.writers(), []);
});

test("HEY-293: past the 90% mark a request with agent is queued while room is left, and takes one place of it", async () => {
  const served = writerBoard();
  served.trackerHolds(239);
  const [roomStatus] = await post(served, { request: "a", agent: "mcp" });
  assert.equal(roomStatus, 200, "239 of 250 has one place under the reserve");
  assert.equal(loadUpkeep(served.dir).queued, 1);
  const [fullStatus] = await post(served, { request: "b", agent: "mcp" });
  assert.equal(fullStatus, 429);
  assert.equal(served.writers().length, 1);
});

testEach("HEY-161: a request without agent is queued at the cap and while the tracker is full", [
  { name: "at the daily cap", arrange: (served: Served) => served.filedToday(3) },
  { name: "with the tracker full", arrange: (served: Served) => served.trackerFull() },
], async ({ arrange }) => {
  const served = writerBoard(3);
  arrange(served);
  const [status] = await post(served, { request: "a person's own" });
  assert.equal(status, 200);
  assert.equal(served.writers().length, 1);
});

testEach("HEY-161: a malformed agent is refused by name, and nothing is queued", [
  { name: "not text", agent: 7 },
  { name: "empty", agent: "  " },
  { name: "two lines", agent: "mcp\nHEY-1" },
  { name: "over 40 characters", agent: "x".repeat(41) },
  { name: "null", agent: null },
], async ({ agent }) => {
  const served = writerBoard();
  await assert.rejects(post(served, { request: "a", agent }), /agent must be one line of at most 40 characters naming who asked/);
  assert.deepEqual(served.writers(), []);
});

testEach("HEY-161: an agent's request takes only quick and auto, and names no form field", [
  { name: "grill", body: { mode: "grill" }, error: /an agent's request has mode "quick"/ },
  { name: "manual placement", body: { placement: "manual" }, error: /an agent's request has placement "auto"/ },
  { name: "a repository", body: { repo: "nbl-ui-netbox" }, error: /an agent's request names no repo/ },
], async ({ body, error }) => {
  const served = writerBoard();
  await assert.rejects(post(served, { request: "a", agent: "mcp", ...body }), error);
  assert.deepEqual(served.writers(), []);
});

test("HEY-161: three unfinished requests refuse a fourth, agent's or not, with the queue's sentence", async () => {
  const served = writerBoard(10);
  for (const index of [1, 2, 3]) served.store.set(queueWriter(served.store.get(), { id: `w${index}`, request: "r", mode: "quick", placement: "auto", form: {}, model: "opus", effort: "high" }, NOW));
  await assert.rejects(post(served, { request: "a", agent: "mcp" }), /3 new-ticket requests are unfinished already/);
});

test("HEY-285: a request that failed for good is asked again with its own text, past the daily cap and not counted against it, once", async () => {
  const served = writerBoard(1);
  served.filedToday(1);
  served.store.set(queueWriter(served.store.get(), { id: "w1", request: "Add a button", mode: "quick", placement: "manual", form: { priority: "high" }, model: "m", effort: "e" }, NOW));
  const fail = (id: string) => served.store.set({ ...served.store.get(), writers: served.writers().map((run) => (run.id === id ? { ...run, phase: "finished" as const, failure: "refused" } : run)) });
  fail("w1");
  const retry = async (id: string) => (await served.api("POST", `/api/writer/${id}/retry`, { body: { agent: "mcp" } })) as [number, any];
  const [status, answer] = await retry("w1");
  const again = served.writers().find(({ id }) => id === answer.id)!;
  assert.equal(status, 200);
  assert.deepEqual([again.request, again.placement, again.form, again.agent, again.capFree, again.phase], ["Add a button", "manual", { priority: "high" }, "mcp", true, "queued"]);
  assert.equal(served.writers()[0].retried, true, "the failed one leaves the list");
  await assert.rejects(async () => retry("w1"), /not one that failed for good/);
  fail(answer.id);
  await assert.rejects(async () => retry(answer.id), /already asked again once outside the daily cap/);
  assert.deepEqual(await post(served, { request: "new", agent: "mcp" }), [429, { error: "held by the daily cap of 1 agent-filed tickets" }], "the cap itself stands");
});

test("HEY-285: a request that filed a ticket is not asked again whole, and a full tracker holds the retry", async () => {
  const served = writerBoard();
  served.store.set({ ...served.store.get(), writers: [{ id: "w1", request: "r", mode: "quick", placement: "auto", form: {}, phase: "finished", queuedAt: NOW, tickets: [{ key: "A11-9", url: null, inPick: null }], failure: "f" }] });
  await assert.rejects(async () => served.api("POST", "/api/writer/w1/retry", { body: { agent: "mcp" } }), /filed A11-9/);
  served.trackerFull();
  assert.equal(((await served.api("POST", "/api/writer/w1/retry", { body: { agent: "mcp" } })) as [number, unknown])[0], 429);
});

test("HEY-293: a retry past the 90% mark is queued while room is left, and takes one place of it", async () => {
  const served = writerBoard();
  served.trackerHolds(239);
  served.store.set({ ...served.store.get(), writers: [{ id: "w1", request: "r", mode: "quick", placement: "auto", form: {}, phase: "finished", queuedAt: NOW, tickets: [], failure: "f" }] });
  const [status] = (await served.api("POST", "/api/writer/w1/retry", { body: { agent: "mcp" } })) as [number, unknown];
  assert.equal(status, 200);
  assert.equal(loadUpkeep(served.dir).queued, 1);
});
