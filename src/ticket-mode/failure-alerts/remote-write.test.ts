/** HEY-507: a send never starts on a connection the store may have closed, so a store that closes its idle ones loses nothing */
import assert from "node:assert/strict";
import type { AddressInfo, Server, Socket } from "node:net";
import { createServer } from "node:net";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { syncFailureAlerts } from "./sweep.ts";

/** Long enough for `fetch` to hand a connection back, so that the next send is the one that meets an idle connection; a send made at once opens another. */
const idle = (): Promise<void> => pause(50);

/** A stand-in store that closes each connection when it is used a second time; `taken` holds the requests it answered. */
async function closingStore() {
  const taken: Buffer[] = [];
  const url = await listening(createServer((socket) => { socket.unref(); answerOnce(socket, taken); }));
  return { url, taken };
}

/** Listen with `server` on a free port, holding the process open for nothing. */
async function listening(server: Server): Promise<string> {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.unref();
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Answer the first request on `socket`, keep it in `taken` and the connection open, then destroy it as soon as a second one begins, as a store whose idle limit has just passed does. */
function answerOnce(socket: Socket, taken: Buffer[]): void {
  let received = Buffer.alloc(0);
  let isAnswered = false;
  socket.on("data", (chunk: Buffer) => {
    if (isAnswered) return void socket.destroy();
    received = Buffer.concat([received, chunk]);
    if (!isWholeRequest(received)) return;
    isAnswered = true;
    taken.push(received);
    socket.write("HTTP/1.1 204 No Content\r\n\r\n");
  });
}

/** Whether `received` holds one whole request: its headers, and as many bytes of body as they name. */
function isWholeRequest(received: Buffer): boolean {
  const end = received.indexOf("\r\n\r\n");
  if (end === -1) return false;
  const length = Number(/content-length: (\d+)/i.exec(received.toString("latin1", 0, end))?.[1] ?? 0);
  return received.length >= end + 4 + length;
}

/** An address nothing listens on. */
async function downStore(): Promise<string> {
  const server = createServer();
  const url = await listening(server);
  await new Promise((done) => server.close(done));
  return url;
}

/** The lines two sends of the figures to `metrics` log about monitoring. */
async function sendFiguresTwice(metrics: string): Promise<string[]> {
  const pool = poolFixture({ tickets: { monitoring: { metrics } } }).restart({});
  const lines = await logged(async () => { await pool.keepRunsCapped(); await idle(); await pool.keepRunsCapped(); });
  return lines.filter((line) => isOfSends(line));
}

/** Whether `request` is a send, not a read of the read door (HEY-592). */
const isSend = (request: Buffer): boolean => !request.toString("latin1").includes(" /read/");

/** Whether `line` is one the sends log: the line a board says once of its read of the other host's store (HEY-592) is not. */
const isOfSends = (line: string): boolean => line.includes("monitoring:") && !line.includes("the other host's store");

/** The lines two sends of the counts to `metrics` log about monitoring. */
async function sendCountsTwice(metrics: string): Promise<string[]> {
  const monitoring = { grafana: null, tokenFile: null, logs: null, metrics };
  const context = { settings: { stateDir: temporaryDirectory("remote-write-"), monitoring }, now: Date.now, calls: createCallLedger(Date.now), deps: {} } as never;
  const lines = await logged(async () => { await syncFailureAlerts(context); await idle(); await syncFailureAlerts(context); });
  return lines.filter((line) => isOfSends(line));
}

test("HEY-507: the figures arrive, and nothing is logged, when the store closes the idle connection as the next send begins", async () => {
  const store = await closingStore();
  assert.deepEqual(await sendFiguresTwice(store.url), []);
  assert.equal(store.taken.length, 2);
});

test("HEY-507: the counts arrive, and nothing is logged, when the store closes the idle connection as the next send begins", async () => {
  const store = await closingStore();
  assert.deepEqual(await sendCountsTwice(store.url), []);
  assert.equal(store.taken.filter((request) => isSend(request)).length, 2);
});

test("HEY-507: a store that is down is one error for the figures", async () => {
  const url = await downStore();
  const lines = await sendFiguresTwice(url);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /the board's figures could not be sent to .*ECONNREFUSED/);
});

test("HEY-507: a store that is down is one error for the counts", async () => {
  const url = await downStore();
  const lines = await sendCountsTwice(url);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /the board's counts could not be sent to .*ECONNREFUSED/);
});
