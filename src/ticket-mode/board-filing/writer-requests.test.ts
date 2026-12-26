// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is a fake in memory and the board's store is an object; nothing is sent
/**
 * HEY-161: a run's writer-request.json is handed to the ticket writer by the filing pass, once, within the daily cap and the tracker-full hold
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { loadSignals } from "../board-signals/store.ts";
import { saveUpkeep } from "../tracker-upkeep/state.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { type Entry, type Queue, type WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { agentFilingHold } from "./agent-hold.ts";
import { agentRequestsToday } from "./agent-requests.ts";
import { loadHeld } from "./held.ts";
import { loadLedger, utcDay } from "./ledger.ts";
import { syncBoardFiling } from "./sweep.ts";
import { MAX_REQUESTS, parseWriterRequests, REQUEST_CHARS, WRITER_REQUEST_FILE, writerRequestId } from "./writer-requests.ts";
import type { QueueSlot } from "./writer-requests.test.types.ts";

const T0 = Date.UTC(2026, 11, 17, 8);
const WRITER = { run: "Run the skill for: {request}, in {dir}.", model: "sonnet", effort: "medium" };

/**
 * A board whose only run is `HEY-9`, with a writer (unless `writer` is null), a daily cap, and every line said kept.
 * @param options the daily cap, and the writer the machine names
 */
function boardOf(options: Readonly<{ dailyCap?: number; writer?: typeof WRITER; noWriter?: true }> = {}) {
  const stateDirectory = temporaryDirectory("writer-requests-");
  const settings = { stateDir: stateDirectory, filing: { afterHours: 6, dailyCap: options.dailyCap ?? 10 }, writer: options.noWriter === true ? null : (options.writer ?? WRITER) };
  const tracker = createFakeTracker([]);
  const queue: QueueSlot = { value: { entries: [{ ticket: { key: "HEY-9" }, phase: "finished" } as unknown as Entry], max: 1, paused: false } };
  const store = { get: () => queue.value, set: (next: Queue) => { queue.value = next; } };
  const clock = { ms: T0 };
  const wakes: string[] = [];
  const said: string[] = [];
  const context = { source: tracker, store, settings, now: () => clock.ms, wake: { run: () => { wakes.push("wake"); } } } as unknown as PoolContext;
  const write = (text: string): void => {
    mkdirSync(ticketDirectory(settings as never, "HEY-9"), { recursive: true });
    writeFileSync(join(ticketDirectory(settings as never, "HEY-9"), WRITER_REQUEST_FILE), text);
  };
  return { stateDir: stateDirectory, said, wakes, write, pass: (): Promise<void> => syncBoardFiling(context, (line) => { said.push(line); }), advance: (ms: number): void => { clock.ms += ms; },
    writers: (): readonly WriterRun[] => queue.value.writers ?? [], dismissAll: (): void => { queue.value = { ...queue.value, writers: [] }; }, finish: (): void => { queue.value = { ...queue.value, writers: (queue.value.writers ?? []).map((run) => ({ ...run, phase: "finished" as const })) }; },
    held: () => loadSignals(stateDirectory).filter(({ kind }) => kind === "filing-held") };
}

test("HEY-161: a run's writer-request.json is queued once, as a quick auto placed request stamped with the run's key and ending with the Asked by line", async () => {
  const board = boardOf();
  board.write(JSON.stringify([{ request: "Write a ticket for the stale lock in the pool" }]));
  await board.pass();
  const [run, ...rest] = board.writers();
  assert.equal(rest.length, 0);
  assert.deepEqual([run.agent, run.mode, run.placement, run.form, run.phase, run.model, run.effort], ["HEY-9", "quick", "auto", {}, "queued", "sonnet", "medium"]);
  assert.equal(run.request, "Write a ticket for the stale lock in the pool\n\nAsked by HEY-9's run.");
  assert.deepEqual(board.wakes, ["wake"], "the pool is woken to start it");
});

test("HEY-161: a second pass, and one a day later, queue nothing more for the same file, even after the person dismisses the finished request", async () => {
  const board = boardOf();
  board.write(JSON.stringify([{ request: "Write a ticket for the stale lock" }]));
  await board.pass();
  await board.pass();
  board.advance(24 * 60 * 60 * 1000);
  await board.pass();
  board.finish();
  await board.pass();
  assert.equal(board.writers().length, 1);
});

test("HEY-161: a queued request is recorded in the ledger as filed with counted false, and in the log of agent requests, which the cap counts", async () => {
  const board = boardOf();
  board.write(JSON.stringify([{ request: "One" }, { request: "Two" }]));
  await board.pass();
  const ledger = loadLedger(board.stateDir);
  const [one, two] = board.writers();
  assert.equal(ledger.filed[writerRequestId("HEY-9", "One")].key, one.id);
  assert.equal(ledger.filed[writerRequestId("HEY-9", "Two")].key, two.id);
  assert.notEqual(one.id, two.id, "two requests in one millisecond have ids of their own");
  assert.equal(ledger.perDay[utcDay(T0)] ?? 0, 0, "the ledger counts tickets; the requests are counted by their log");
  assert.equal(agentRequestsToday(board.stateDir, T0), 2);
});

test("HEY-161: at the daily cap an entry is held as a filing-held signal, queued nowhere, and queued on a later day", async () => {
  const board = boardOf({ dailyCap: 1 });
  board.write(JSON.stringify([{ request: "First" }, { request: "Second" }]));
  await board.pass();
  assert.deepEqual(board.writers().map(({ request }) => request.split("\n", 1)[0]), ["First"]);
  const [held] = board.held();
  assert.match(held.reason, /^held by the daily cap of 1 agent-filed tickets: would queue the ticket-writer request "Second" \(asked by HEY-9's run\)$/);
  assert.equal(held.target, writerRequestId("HEY-9", "Second"));
  assert.deepEqual(loadHeld(board.stateDir).map(({ title, runKey, why }) => [title, runKey, why]), [["Second", "HEY-9", "cap"]]);
  board.finish();
  board.advance(24 * 60 * 60 * 1000);
  await board.pass();
  assert.deepEqual(board.writers().map(({ request }) => request.split("\n", 1)[0]), ["First", "Second"]);
  assert.deepEqual(board.held(), []);
});

test("HEY-161: a full tracker holds every entry", async () => {
  const board = boardOf();
  saveUpkeep(board.stateDir, { countedAt: null, active: 249, limit: 250, archivedAt: null });
  board.write(JSON.stringify([{ request: "First" }]));
  await board.pass();
  assert.deepEqual(board.writers(), []);
  assert.match(board.held()[0].reason, /^held because the tracker is near or at its issue limit: would queue/);
});

test("HEY-161: more than 3 entries reads the first 3 and says so", async () => {
  const board = boardOf();
  board.write(JSON.stringify(["a", "b", "c", "d", "e"].map((request) => ({ request }))));
  await board.pass();
  assert.equal(board.writers().length, MAX_REQUESTS);
  assert.ok(board.said.some((line) => line.includes("holds 5 requests: only the first 3 are read")));
});

test("HEY-161: a malformed file is skipped with one log line, however many passes read it, and a bad entry is dropped beside the good ones", async () => {
  const board = boardOf();
  board.write("{ not json");
  await board.pass();
  await board.pass();
  assert.deepEqual(board.writers(), []);
  assert.equal(board.said.filter((line) => line.includes("is not an array of requests")).length, 1);
  board.write(JSON.stringify([{ request: "" }, "text", { request: "Good" }]));
  await board.pass();
  assert.deepEqual(board.writers().map(({ request }) => request.split("\n", 1)[0]), ["Good"]);
});

test("HEY-161: a machine with no tickets.writer queues nothing and says so once", async () => {
  const board = boardOf({ noWriter: true });
  board.write(JSON.stringify([{ request: "First" }]));
  await board.pass();
  await board.pass();
  assert.deepEqual(board.writers(), []);
  assert.equal(board.said.filter((line) => line.includes("names no tickets.writer: nothing is queued")).length, 1);
});

test("HEY-161: while three requests are unfinished the entry is not queued, nor recorded, so the next pass queues it", async () => {
  const board = boardOf();
  board.write(JSON.stringify([{ request: "One" }, { request: "Two" }, { request: "Three" }]));
  await board.pass();
  assert.equal(board.writers().length, 3);
  board.write(JSON.stringify([{ request: "Four" }]));
  await board.pass();
  assert.equal(board.writers().length, 3);
  assert.ok(board.said.some((line) => line.includes("was not queued: 3 new-ticket requests are unfinished already")));
  board.finish();
  await board.pass();
  assert.equal(board.writers().length, 4);
});

test("HEY-161: the entries count against the same cap the hold reads, and still do once the person dismisses the requests", async () => {
  const board = boardOf({ dailyCap: 2 });
  board.write(JSON.stringify([{ request: "One" }, { request: "Two" }]));
  await board.pass();
  board.dismissAll();
  const requestedToday = agentRequestsToday(board.stateDir, T0);
  assert.equal(agentFilingHold({ ledger: loadLedger(board.stateDir), requestedToday, trackerFull: false, dailyCap: 2, now: T0 })?.why, "cap");
});

test("HEY-161: parseWriterRequests reads at most 3, trims, and names the entry it drops", () => {
  const read = parseWriterRequests(JSON.stringify([{ request: "  one  " }, 7, { request: "two" }, { request: "three" }, { request: "four" }]), "HEY-9");
  assert.deepEqual(read.requests, ["one", "two"]);
  assert.deepEqual(read.skipped, [`${WRITER_REQUEST_FILE} of HEY-9 holds 5 requests: only the first 3 are read`, `request 2 of HEY-9 has no \`request\` of 1 to ${REQUEST_CHARS} characters: dropped`]);
});

test("HEY-293: a request handed to the ticket writer takes one place of the tracker's filing room", async () => {
  const board = boardOf();
  saveUpkeep(board.stateDir, { countedAt: null, active: 239, limit: 250, archivedAt: null });
  board.write(JSON.stringify([{ request: "First" }, { request: "Second" }]));
  await board.pass();
  await board.pass();
  assert.equal(board.writers().length, 1, "its place is still taken at the next refresh");
  assert.match(board.held()[0].reason, /^held because the tracker is near or at its issue limit: would queue the ticket-writer request "Second"/);
});
