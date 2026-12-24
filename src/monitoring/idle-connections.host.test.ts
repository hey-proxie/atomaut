// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- it runs only docker compose on a throwaway project of its own, and the Vector binary the caller names
/**
 * Vector keeps an idle connection for 90 s, so whatever it writes to must keep one longer: a receiver that closes it just as Vector writes on it again makes the send fail once and be retried (HEY-364). The two
 * stores of the installed compose file and the two receivers of `receive.yaml` are each left idle for 95 s, all at once. Meanwhile Vector writes every 2 s to stand-ins: those that close at about 2 s give the retry
 * the panels showed, and one that closes at 30 s gives none. Run with ATOMAUT_HOST_TESTS=1 and ATOMAUT_VECTOR_BIN=<a Vector 0.64.0 binary> on a host with Docker: CI has neither. It takes under 2 minutes.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { connect, createServer, type Server } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { stringify } from "yaml";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { writeStoreFiles } from "./install.ts";
import { receiveConfig } from "./render.ts";
import { freePort, until, WAIT_MS } from "./store-fixture.ts";

const binary = process.env.ATOMAUT_VECTOR_BIN;
const skip = process.env.ATOMAUT_HOST_TESTS === "1" && binary !== undefined ? false : "set ATOMAUT_HOST_TESTS=1 and ATOMAUT_VECTOR_BIN";

/** Longer than the 90 s Vector keeps an idle connection. */
const IDLE_MS = 95_000;
const SENDING_MS = 56_000;
/** The race is a millisecond or two wide, so several stand-ins sit a millisecond apart around the 2 s between Vector's sends. */
const RACING_MS = [1996, 1997, 1998, 1999, 2000, 2001];
const PATIENT_MS = 30_000;

const project = `atomaut-monitoring-idle-${process.pid}`;
const children: ChildProcess[] = [];
const servers: Server[] = [];
let isStarted = false;

after(() => {
  for (const child of children) child.kill();
  for (const server of servers) server.close();
  if (isStarted) execFileSync("docker", ["compose", "--project-name", project, "down", "--volumes"], { stdio: "ignore" });
});

/** The ports of the two stores, started from the installed compose file. */
async function startStores(): Promise<number[]> {
  const dir = tmpDir("monitoring-idle-");
  writeStoreFiles(dir, process.getuid?.() ?? 0);
  const [logs, metrics] = [await freePort(), await freePort()];
  const env = { ...process.env, MONITORING_UID: String(process.getuid?.()), MONITORING_LOGS_PORT: String(logs), MONITORING_METRICS_PORT: String(metrics) };
  isStarted = true;
  execFileSync("docker", ["compose", "--project-name", project, "--project-directory", dir, "--file", join(dir, "compose.yaml"), "up", "--detach", "victorialogs", "victoriametrics"], { env, stdio: "ignore" });
  for (const port of [logs, metrics]) await until("a store answers", async () => (await fetch(`http://127.0.0.1:${port}/health`)).ok);
  return [logs, metrics];
}

/** Vector with the configuration `yaml`, and what it has written to stderr so far. */
function vector(yaml: string): () => string {
  const config = join(tmpDir("vector-idle-"), "vector.yaml");
  writeFileSync(config, yaml);
  const child = spawn(binary ?? "", ["--config", config], { stdio: ["ignore", "ignore", "pipe"] });
  children.push(child);
  let said = "";
  child.stderr.on("data", (chunk) => { said += String(chunk); });
  return () => said;
}

/** The ports of the two receivers a shipping host's tunnel ends at. */
async function startReceivers(): Promise<number[]> {
  const receive = { logs: await freePort(), metrics: await freePort() };
  const nowhere = { logs: await freePort(), metrics: await freePort() };
  vector(`data_dir: "${tmpDir("vector-receive-")}"\n${receiveConfig(nowhere, receive)}`);
  for (const port of [receive.logs, receive.metrics]) await until("a receiver listens", () => isListening(port));
  return [receive.logs, receive.metrics];
}

const isListening = (port: number): Promise<boolean> =>
  new Promise((done) => {
    const socket = connect(port, "127.0.0.1", () => { socket.destroy(); done(true); });
    socket.on("error", () => done(false));
  });

/** Whether the server on `port`, asked once, still holds the connection {@link IDLE_MS} after. */
function holdsIdle(port: number): Promise<boolean> {
  return new Promise((done, fail) => {
    let isAnswered = false;
    const socket = connect(port, "127.0.0.1", () => socket.write("GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"));
    const finish = (held: boolean) => { clearTimeout(timer); socket.destroy(); return isAnswered ? done(held) : fail(new Error(`no answer from port ${port}`)); };
    const timer = setTimeout(() => finish(true), IDLE_MS);
    socket.on("data", () => { isAnswered = true; });
    socket.on("close", () => finish(false));
    socket.on("error", () => finish(false));
  });
}

/** The port of a receiver that answers each request and closes the connection once it has been idle for `idleMs`. */
async function standIn(idleMs: number): Promise<number> {
  const server = createServer((socket) => {
    let timer: NodeJS.Timeout | undefined;
    socket.on("data", () => {
      clearTimeout(timer);
      socket.write("HTTP/1.1 204 No Content\r\n\r\n");
      timer = setTimeout(() => socket.destroy(), idleMs);
    });
    socket.on("error", () => socket.destroy());
  });
  servers.push(server);
  await new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); });
  return (server.address() as { port: number }).port;
}

/** What Vector says while it writes a line every 2 s to a stand-in that closes at each of `idleMs`, each under a sink named for it. */
async function sendingTo(idleMs: readonly number[]): Promise<() => string> {
  const sinks = await Promise.all(idleMs.map(async (ms) => [`closes_at_${ms}`, { type: "http", inputs: ["lines"], uri: `http://127.0.0.1:${await standIn(ms)}/`,
    encoding: { codec: "json" }, healthcheck: { enabled: false }, batch: { max_events: 1 } }] as const));
  return vector(stringify({ data_dir: tmpDir("vector-send-"), sources: { lines: { type: "demo_logs", format: "json", interval: 2 } }, sinks: Object.fromEntries(sinks) }));
}

const RETRY = /Retrying after error.*client error \(SendRequest\)|client error \(SendRequest\).*Retrying/;

test("the stores and the receivers hold an idle connection past Vector's 90 s, and one closed as Vector writes on it is the retry the panels showed", { skip, timeout: WAIT_MS }, async () => {
  const receivers = [...await startStores(), ...await startReceivers()];
  const held = Promise.all(receivers.map(holdsIdle));
  const [racing, patient] = [await sendingTo(RACING_MS), await sendingTo([PATIENT_MS])];
  await sleep(SENDING_MS);
  assert.match(racing(), RETRY, "a receiver that closes at about 2 s");
  assert.doesNotMatch(patient(), RETRY, "one that closes at 30 s");
  assert.deepEqual(await held, [true, true, true, true], "the log store, the metrics store, and the receivers of lines and of metrics");
});
