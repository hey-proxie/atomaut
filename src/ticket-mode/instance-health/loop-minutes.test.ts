/** HEY-28: the request thread keeps each minute of its loop and its page reads in a file, which outlives a restart. */
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { loopRows } from "../../install/doctor/doctor-loop.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { RereadClones } from "../host-clones/host-clones.types.ts";
import { outsideClient } from "../outside-calls/outside-client.ts";
import { serveRequests } from "../request-thread.ts";
import type { BoardPort } from "../request-thread.types.ts";
import { claimantOf } from "../settings/instance-identity.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import type { RequestThreadData } from "../thread-messages.ts";
import { REQUEST_THREAD } from "../thread-messages.ts";
import { captureHost } from "../ui-server/capture.ts";
import type { Callback } from "./index.types.ts";
import { createLoopRecorder, loopMinutesPath, parseMinutes, READS_A_ROUTE, TRIM_ABOVE_LINES, TRIM_TO_LINES } from "./loop-minutes.ts";
import type { ListeningAddress, LoopRecorder, MessageListener, StandInBoard } from "./loop-minutes.types.ts";

const noop = (): void => undefined;
const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 16, 14, 0);
const KEY = "a".repeat(48);

const read = (path: string) => parseMinutes(readFileSync(path, "utf8"));

/** Forty minutes of `recorder`, each with one read, the seventh the slowest. */
async function recordFortyMinutes(recorder: LoopRecorder): Promise<void> {
  for (let at = 1; at <= 40; at += 1) await recordMinute(recorder, at);
}

/** Minute `at` of `recorder`: one read, and a p99 of 63 ms in the seventh. */
async function recordMinute(recorder: LoopRecorder, at: number): Promise<void> {
  recorder.read("/api/config", 4);
  await recorder.minute({ at: START + at * MINUTE, p99Ms: at === 7 ? 63 : 2 });
}

test("a restart keeps the hour: a second recorder appends to the first one's file, and the doctor counts them all", async () => {
  const path = loopMinutesPath(temporaryDirectory("loop-minutes-"));
  const first = createLoopRecorder({ path, live: () => 1 });
  await recordFortyMinutes(first);
  await createLoopRecorder({ path, live: () => 1 }).minute({ at: START + 41 * MINUTE, p99Ms: 1 });
  const rows = loopRows(readFileSync(path, "utf8"), START + 41 * MINUTE, path);
  assert.deepEqual(rows.map(({ detail }) => detail), ["worst request-thread p99 63 ms at 14:07Z, over 41 minutes with a run live in the last hour",
    "slowest /api/config p99 4 ms, 40 reads in the last hour"]);
});

test("a minute holds its own reads, to 0.1 ms, and the runs live as it ends", async () => {
  const path = loopMinutesPath(temporaryDirectory("loop-minutes-"));
  let live = 2;
  const recorder = createLoopRecorder({ path, live: () => live });
  recorder.read("/api/config", 12.345);
  await recorder.minute({ at: START, p99Ms: 3.2 });
  live = 0;
  await recorder.minute({ at: START + MINUTE, p99Ms: 0 });
  assert.deepEqual(read(path), [{ at: START, p99Ms: 3.2, live: 2, reads: { "/api/config": [12.3] }, own: { "/api/config": [12.3] }, trackerWaits: {}, boardHourP99Ms: null, forwarded: {} },
    { at: START + MINUTE, p99Ms: 0, live: 0, reads: {}, own: {}, trackerWaits: {}, boardHourP99Ms: null, forwarded: {} }]);
});

test("HEY-42: a minute holds the board's hour figure and the forwarded reads, apart from the reads the doctor judges", async () => {
  const path = loopMinutesPath(temporaryDirectory("loop-minutes-"));
  const recorder = createLoopRecorder({ path, live: () => 1, boardHourP99Ms: () => 62 });
  recorder.forwarded("/api/lessons", 500);
  await recorder.minute({ at: START, p99Ms: 1 });
  assert.deepEqual(read(path), [{ at: START, p99Ms: 1, live: 1, reads: {}, own: {}, trackerWaits: {}, boardHourP99Ms: 62, forwarded: { "/api/lessons": [500] } }]);
  assert.equal(loopRows(readFileSync(path, "utf8"), START, path)[1].name, "live-run hour", "the doctor sees no page read");
});

test("HEY-42: a line written before the two fields still reads, and one whose fields are not of their type does not", () => {
  const old = { at: START, p99Ms: 1, live: 1, reads: {} };
  const lines = [old, { ...old, boardHourP99Ms: "62" }, { ...old, forwarded: { "/api/lessons": 5 } }].map((line) => JSON.stringify(line)).join("\n");
  assert.deepEqual(parseMinutes(lines), [{ ...old, boardHourP99Ms: null }]);
});

test("HEY-402: a minute holds each read's own time and each wait on the tracker above zero, by path", async () => {
  const path = loopMinutesPath(temporaryDirectory("loop-minutes-"));
  const recorder = createLoopRecorder({ path, live: () => 1 });
  recorder.read("/api/search", 4235, 10);
  recorder.read("/api/config", 4);
  await recorder.minute({ at: START, p99Ms: 1 });
  const [{ reads, own, trackerWaits }] = read(path);
  assert.deepEqual([reads, own, trackerWaits], [{ "/api/search": [4235], "/api/config": [4] }, { "/api/search": [10], "/api/config": [4] }, { "/api/search": [4225] }]);
});

test("HEY-402: a line written before the split still reads, and one whose own time or waits are not durations by path does not", () => {
  const old = { at: START, p99Ms: 1, live: 1, reads: {} };
  const lines = [old, { ...old, own: { "/api/config": 5 } }, { ...old, trackerWaits: "slow" }].map((line) => JSON.stringify(line)).join("\n");
  assert.deepEqual(parseMinutes(lines), [{ ...old, boardHourP99Ms: null }]);
});

test("HEY-402: the request thread records a read's wait on Linear apart from the board's own time", async () => {
  const slowLinear = { ...QUIET_PLUGINS, read: async () => outsideClient.call("linear", () => sleep(300)) as never };
  const thread = await startedThread(null, slowLinear);
  try {
    await assertRecordsTheWaitApart(thread);
  } finally {
    thread.stop();
  }
});

/** Reads the plugins on `port`, ends the minute with `endMinute` and asserts the file at `path` holds that read's wait on Linear apart from the board's time. */
async function assertRecordsTheWaitApart({ port, path, endMinute }: Awaited<ReturnType<typeof startedThread>>): Promise<void> {
  await statusOf(port, "/api/plugins");
  endMinute();
  await written(path);
  const [{ reads, own, trackerWaits }] = read(path);
  const [ms, ownMs, waitedMs] = [reads, own, trackerWaits].map((each) => each?.["/api/plugins"]?.[0] ?? 0);
  assert.ok(waitedMs > 100 && ownMs < ms, `took ${ms} ms, own ${ownMs} ms, waited ${waitedMs} ms`);
}

test(`a minute keeps at most ${READS_A_ROUTE} durations of a route, the longest`, async () => {
  const path = loopMinutesPath(temporaryDirectory("loop-minutes-"));
  const recorder = createLoopRecorder({ path, live: () => 1 });
  Array.from({ length: READS_A_ROUTE + 10 }, (_, index) => recorder.read("/api/queue", index + 1));
  await recorder.minute({ at: START, p99Ms: 1 });
  const kept = read(path)[0].reads["/api/queue"];
  assert.deepEqual([kept.length, Math.min(...kept), Math.max(...kept)], [READS_A_ROUTE, 11, READS_A_ROUTE + 10]);
});

test(`a file past ${TRIM_ABOVE_LINES} lines is cut to its newest ${TRIM_TO_LINES}`, async () => {
  const path = loopMinutesPath(temporaryDirectory("loop-minutes-"));
  writeFileSync(path, Array.from({ length: TRIM_ABOVE_LINES - 1 }, (_, at) => `${JSON.stringify({ at, p99Ms: 1, live: 0, reads: {} })}\n`).join(""));
  const recorder = createLoopRecorder({ path, live: () => 0 });
  await recorder.minute({ at: 1000, p99Ms: 1 });
  assert.equal(read(path).length, TRIM_ABOVE_LINES, "at the limit it is left whole");
  await recorder.minute({ at: 1001, p99Ms: 1 });
  const kept = read(path);
  assert.deepEqual([kept.length, kept[0].at, kept.at(-1)?.at], [TRIM_TO_LINES, TRIM_ABOVE_LINES + 1 - TRIM_TO_LINES, 1001]);
});

test("a line a stopped instance cut short does not take the next minute with it", async () => {
  const path = loopMinutesPath(temporaryDirectory("loop-minutes-"));
  appendFileSync(path, "{\"at\":1,\"p99");
  await createLoopRecorder({ path, live: () => 1 }).minute({ at: START, p99Ms: 1 });
  assert.deepEqual(read(path).map(({ at }) => at), [START]);
});

test("a write that fails is said once, never thrown, and the next minute is written when it can be", async () => {
  const path = loopMinutesPath(temporaryDirectory("loop-minutes-"));
  mkdirSync(path, { recursive: true });
  const said: string[] = [];
  const recorder = createLoopRecorder({ path, live: () => 1, err: (line) => { said.push(line); } });
  await recorder.minute({ at: START, p99Ms: 1 });
  await recorder.minute({ at: START + MINUTE, p99Ms: 1 });
  assert.equal(said.length, 1);
  assert.match(said[0], /the minute's readings could not be written to .*loop-minutes\.jsonl/);
  rmdirSync(path);
  await recorder.minute({ at: START + 2 * MINUTE, p99Ms: 1 });
  assert.deepEqual(read(path).map(({ at }) => at), [START + 2 * MINUTE]);
});

test("a state folder that is not there yet is made", async () => {
  const path = loopMinutesPath(join(temporaryDirectory("loop-minutes-"), "state"));
  await createLoopRecorder({ path, live: () => 1 }).minute({ at: START, p99Ms: 1 });
  assert.equal(read(path).length, 1);
});

const freePort = (): Promise<number> => new Promise((done) => {
  const server = createServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address() as ListeningAddress;
    server.close(() => done(port));
  });
});

test("the request thread writes each minute the reads it answered itself, by path: no /api/health, forwarded request, write or refused caller", async () => {
  const thread = await startedThread(null, QUIET_PLUGINS);
  try {
    await assertRecordsItsOwnReads(thread);
  } finally {
    thread.stop();
  }
});

test("HEY-42: a forced re-check of the plugins is timed apart from the read a page opens with", async () => {
  const thread = await startedThread(null, QUIET_PLUGINS);
  try {
    await assertTimesAReCheckApart(thread);
  } finally {
    thread.stop();
  }
});

/** Ends the minute of `thread` once its line is written, and stops the thread whether or not the write succeeded. */
async function endMinuteAndStop(thread: Awaited<ReturnType<typeof startedThread>>): Promise<void> {
  try {
    thread.endMinute();
    await written(thread.path);
  } finally {
    thread.stop();
  }
}

test("HEY-42: a minute records the hour figure of the board thread's latest snapshot", async () => {
  const thread = await startedThread({ loop: { lastHour: { p99Ms: 62 } } }, QUIET_PLUGINS);
  await endMinuteAndStop(thread);
  assert.equal(read(thread.path)[0].boardHourP99Ms, 62);
});

/** Reads the plugins on `port` as a page opens them and then with a forced re-check, ends the minute with `endMinute` and asserts the file at `path` holds each under its own name. */
async function assertTimesAReCheckApart({ port, path, endMinute }: Awaited<ReturnType<typeof startedThread>>): Promise<void> {
  await statusOf(port, "/api/plugins");
  await statusOf(port, "/api/plugins?check");
  endMinute();
  await written(path);
  assert.deepEqual(Object.entries(read(path)[0].reads).map(([name, durations]) => [name, durations.length]), [["/api/plugins", 1], ["/api/plugins?check", 1]]);
}

/** Makes one request of each kind of the request thread on `port`, ends its minute with `endMinute` and asserts what the file at `path` holds of them. */
async function assertRecordsItsOwnReads({ port, path, endMinute }: Awaited<ReturnType<typeof startedThread>>): Promise<void> {
  const startedAt = Date.now();
  assert.equal(await statusOf(port, "/api/config"), 200);
  assert.equal(await statusOf(port, "/api/writer"), 200);
  assert.equal(await statusOf(port, "/api/writer?again=1"), 200);
  assert.equal(await statusOf(port, "/api/health"), 200);
  const tickets = await fetch(`http://127.0.0.1:${port}/api/tickets`, { headers: { "x-ticket-token": KEY } });
  assert.equal(tickets.status, 400, "a route that throws, as a tracker that cannot be asked does");
  assert.match(await tickets.text(), /the stand-in tracker lists nothing/, "HEY-539: the tracker is answered here, and a read never waits on api.linear.app");
  assert.equal(await statusOf(port, "/api/session-asks"), 200, "forwarded to the board thread");
  assert.equal(await statusOf(port, "/api/paused", { method: "POST" }), 200, "a write");
  assert.equal(await statusOf(port, "/api/queue", { key: "b".repeat(48) }), 401);
  endMinute();
  await written(path);
  const [minute, ...rest] = read(path);
  assert.deepEqual(rest, []);
  assert.equal(minute.live, 1, "the running run, not the queued one");
  assert.deepEqual(Object.entries(minute.reads).map(([route, durations]) => [route, durations.length]), [["/api/config", 1], ["/api/writer", 2], ["/api/tickets", 1]]);
  assert.deepEqual(Object.entries(minute.forwarded ?? {}).map(([route, durations]) => [route, durations.length]), [["/api/session-asks", 1]], "HEY-42: a forwarded read is kept apart, and a write is not a read");
  assert.equal(minute.boardHourP99Ms, null, "the board thread has sent no figures");
  assert.ok(minute.reads["/api/config"].every((ms) => ms >= 0));
  assert.equal(minute.own?.["/api/config"].length, minute.reads["/api/config"].length, "HEY-402: an own time for each read");
  assert.ok(minute.p99Ms >= 0 && minute.at >= startedAt - MINUTE);
}

/** The status the server on `port` answers a request of `method` for `path` with, asked with `key`. */
const statusOf = async (port: number, path: string, { method = "GET", key = KEY } = {}): Promise<number> => {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { "x-ticket-token": key } });
  return response.status;
};

/** Waits, for two seconds at most, for the file at `path` to hold a minute: the file exists as soon as its append opens it, a moment before the line is in it. */
async function written(path: string): Promise<void> {
  for (let poll = 0; poll < 200 && !(existsSync(path) && read(path).length > 0); poll += 1) await sleep(10);
}

/**
 * A started request thread on a free port whose board thread sent `figures`, whose Plugins section is `plugins`, its minutes ended by hand. Its Plugins section is a stand-in's: the plugins'
 * own checks run programs, and more of them the longer the server lives.
 */
const QUIET_PLUGINS = { read: async () => ({}) as never, secretChecks: async () => ({}) as never };

/** A tracker that asks no service: the plugin's own would call api.linear.app, and one read of `/api/config` then waits on its answer and its retries (HEY-539). */
const QUIET_TRACKER = { assigned: async () => { throw new Error("the stand-in tracker lists nothing"); } } as unknown as NonNullable<Parameters<typeof serveRequests>[2]>["tracker"];

async function startedThread(figures: unknown, plugins: NonNullable<Parameters<typeof serveRequests>[2]>["plugins"]) {
  const port = await freePort();
  const data = requestData(port, figures);
  const board = standInBoard();
  const minutes: Callback[] = [];
  const server = await serveRequests(data, board.port, { every: (run) => { minutes.push(run); return noop; }, plugins, tracker: QUIET_TRACKER });
  await board.listening;
  const stop = () => {
    server.closeAllConnections();
    server.close();
  };
  return { port, path: loopMinutesPath(data.settings.stateDir), endMinute: () => minutes[0](), stop };
}

/** What the request thread starts with over a throwaway host on `port`: one run running and one queued, and the board thread's `figures`. */
function requestData(port: number, figures: unknown): RequestThreadData {
  const directory = temporaryDirectory("request-minutes-");
  const keyPath = join(directory, "linear-key");
  writeFileSync(keyPath, "placeholder\n", { mode: 0o600 });
  const settings = parseTicketSettings(captureHost({ checkout: directory, stateDir: join(directory, "state"), binDir: join(directory, "bin"), port, uiPort: port + 1, keyPath }));
  const queue = { max: 2, paused: false, entries: [{ ticket: { key: "NBF-1" }, phase: "running" }, { ticket: { key: "NBF-2" }, phase: "queued" }] };
  const snapshot = { queue, held: null, pullReviews: {}, claimWarning: null, hostAlerts: [], reviewerState: null, terminal: null, update: { version: "v1", note: null, next: null }, loop: null, blocking: [],
    figures, githubCalls: null, at: 0 } as unknown as RequestThreadData["snapshot"];
  return { role: REQUEST_THREAD, settings, key: KEY, claimant: claimantOf(settings), paths: { queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json") },
    snapshot, toolVersion: "v0.1.0", agentOrgVersion: "0.1.0" };
}

/** A board thread that answers each forwarded request with a 200 and says when the request thread listens. */
function standInBoard(): StandInBoard {
  let tell: MessageListener = noop;
  const { promise: listening, resolve: heard }: PromiseWithResolvers<void> = Promise.withResolvers();
  const forwardedAnswer = (id: number) => tell({ kind: "answer", id, status: 200, value: {}, known: { tickets: [], claims: [] } });
  const port: BoardPort = {
    on: (_event, listener) => { tell = listener; },
    postMessage: (message) => {
      if (message.kind === "listening") heard();
      else if (message.kind === "call") setImmediate(forwardedAnswer, message.id);
    },
  };
  return { port, listening };
}

test("HEY-706: the request thread, which holds its own settings, reads the host file's clones again while it runs", async () => {
  const port = await freePort();
  const data = requestData(port, {});
  const hostPath = join(temporaryDirectory("request-clones-"), "host.json");
  writeFileSync(hostPath, JSON.stringify({ clones: { foresay: "/repos/announcement-emulator" } }));
  const board = standInBoard();
  const rereads: RereadClones[] = [];
  let isStopped = false;
  const stopped = () => { isStopped = true; };
  const server = await serveRequests({ ...data, paths: { ...data.paths, hostPath } }, board.port, { every: () => noop, plugins: QUIET_PLUGINS, tracker: QUIET_TRACKER, rereadEvery: (run) => { rereads.push(run); return stopped; } });
  await board.listening;
  await rereads[0]();
  assert.deepEqual(data.settings.clones, { foresay: "/repos/announcement-emulator" });
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  assert.equal(isStopped, true, "the timer ends with the server");
});
