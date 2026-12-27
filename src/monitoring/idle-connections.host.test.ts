/**
 * Vector keeps an idle connection for 90 s, so whatever it writes to must keep one longer: a receiver that closes it just as Vector writes on it again makes the send fail once and be retried (HEY-364). The two
 * stores of the installed compose file and the two receivers of `receive.yaml` are each left idle for 95 s, all at once. Meanwhile Vector writes every 2 s to stand-ins: one that closes as Vector writes on it again gives the retry
 * the panels showed, and one that closes after 30 idle seconds gives none. Run with ATOMAUT_HOST_TESTS=1 and ATOMAUT_VECTOR_BIN=<a Vector 0.64.0 binary> on a host with Docker: CI runs it where a change reaches it, and each night. It takes under 2 minutes.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { connect, createServer, type Server, type Socket } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { stringify } from "yaml";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { binary, startStores, stopAll, vector } from "./idle-connections-fixture.ts";
import { receiveConfig } from "./render.ts";
import type { StderrSoFar } from "./idle-connections-fixture.types.ts";
import type { ListeningPort } from "./idle-connections.host.types.ts";
import { freePort, until, WAIT_MS } from "./store-fixture.ts";

const skip = binary !== undefined && process.env.ATOMAUT_HOST_TESTS === "1" ? false : "set ATOMAUT_HOST_TESTS=1 and ATOMAUT_VECTOR_BIN";

/** Longer than the 90 s Vector keeps an idle connection. */
const IDLE_MS = 95_000;
const SENDING_MS = 56_000;
const PATIENT_MS = 30_000;

const servers: Server[] = [];

after(() => {
  stopAll();
  for (const server of servers) server.close();
});

/** The ports of the two receivers a shipping host's tunnel ends at. */
async function startReceivers(): Promise<number[]> {
  const receive = { logs: await freePort(), metrics: await freePort() };
  const nowhere = { logs: await freePort(), metrics: await freePort() };
  vector(`data_dir: "${temporaryDirectory("vector-receive-")}"\n${receiveConfig({ ports: nowhere, receive })}`);
  for (const port of [receive.logs, receive.metrics]) await until("a receiver listens", () => isListening(port));
  return [receive.logs, receive.metrics];
}

const isListening = (port: number): Promise<boolean> =>
  new Promise((done) => {
    const socket = connect(port, "127.0.0.1", () => { socket.destroy(); done(true); });
    socket.on("error", () => done(false));
  });

/** Whether the server on `port`, asked once, still holds the connection {@link IDLE_MS} after. */
async function isHoldingIdle(port: number): Promise<boolean> {
  const socket = connect(port, "127.0.0.1", () => socket.write("GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"));
  socket.on("error", () => socket.destroy());
  await new Promise((done, fail) => {
    socket.once("data", done);
    socket.once("close", () => fail(new Error(`no answer from port ${port}`)));
  });
  await sleep(IDLE_MS);
  const isHeld = !socket.readableEnded && !socket.destroyed;
  socket.destroy();
  return isHeld;
}

/** What Vector says while it writes a line every 2 s to the stand-in on `port`. */
function sendingTo(port: number): StderrSoFar {
  const sink = { type: "http", inputs: ["lines"], uri: `http://127.0.0.1:${port}/`, encoding: { codec: "json" }, healthcheck: { enabled: false }, batch: { max_events: 1 } };
  return vector(stringify({ data_dir: temporaryDirectory("vector-send-"), sources: { lines: { type: "demo_logs", format: "json", interval: 2 } }, sinks: { stand_in: sink } }));
}

const ANSWER = "HTTP/1.1 204 No Content\r\n\r\n";

/** The port of a receiver that answers each request and closes the connection once it has been idle for `idleMs`. */
function patientStandIn(idleMs: number): Promise<number> {
  return standIn((socket) => {
    let timer: NodeJS.Timeout | undefined;
    socket.on("data", () => {
      clearTimeout(timer);
      socket.write(ANSWER);
      timer = setTimeout(() => socket.destroy(), idleMs);
    });
  });
}

/** The port of a receiver that answers the first request of a connection and closes it as the next is written on it: the close and the write meet every time, where two clocks met now and then. */
function closingStandIn(): Promise<number> {
  return standIn((socket) => {
    socket.once("data", () => {
      socket.write(ANSWER);
      socket.once("data", () => socket.destroy());
    });
  });
}

/** The port of a server that does with each connection what `serve` says. */
async function standIn(serve: (socket: Socket) => void): Promise<number> {
  const server = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    serve(socket);
  });
  servers.push(server);
  await new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); });
  return (server.address() as ListeningPort).port;
}

const RETRY = /Retrying after error.*client error \(SendRequest\)|client error \(SendRequest\).*Retrying/;

test("the stores and the receivers hold an idle connection past Vector's 90 s, and one closed as Vector writes on it is the retry the panels showed", { skip, timeout: WAIT_MS }, async () => {
  const receivers = [...(await startStores()), ...(await startReceivers())];
  const held = Promise.all(receivers.map(isHoldingIdle));
  const racing = sendingTo(await closingStandIn());
  const patient = sendingTo(await patientStandIn(PATIENT_MS));
  await sleep(SENDING_MS);
  assert.match(racing(), RETRY, "a receiver that closes as Vector writes on it");
  assert.doesNotMatch(patient(), RETRY, "one that closes at 30 s");
  assert.deepEqual(await held, [true, true, true, true], "the log store, the metrics store, and the receivers of lines and of metrics");
});
