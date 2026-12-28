/**
 * THE PORT STAYS OPEN OVER A RESTART (HEY-414). A holder process stands in for systemd: it listens, then blocks in `spawnSync`, so it never accepts, and starts one receiver after another with the
 * socket as fd 3. What arrives between two of them waits in the kernel's queue. The host's service manager is not asked anything.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import type { QueueLine } from "../../event-receiver.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import type { ReceiverUnderTest, SentDelivery, WaitCondition } from "./event-receiver-restart.e2e.types.ts";

const SECRET = "restart-secret";
const RECEIVER = fileURLToPath(new URL("../../event-receiver.ts", import.meta.url));
/** The socket is handed over by systemd, so only on Linux. macOS reset a connection in 5 of 40 runs of the restart under load, and Linux in none of 140. */
const HANDED_OVER = { skip: process.platform !== "linux" && "the port is handed over by systemd, and macOS resets a connection now and then" };
const BODY = JSON.stringify({ action: "opened", number: 7, repository: { full_name: "a/b" }, pull_request: { number: 7, head: { sha: "abc" } } });

/** Listens on the port it is given, and runs the command after it with that socket as fd 3, again each time the command exits cleanly. */
const HOLDER = `
const { spawnSync } = require("node:child_process");
const [port, ...command] = process.argv.slice(1);
const server = require("node:net").createServer();
server.listen(Number(port), "127.0.0.1", () => {
  for (;;) {
    const run = spawnSync("sh", ["-c", 'echo "pid $$"; LISTEN_FDS=1 LISTEN_PID=$$ exec "$@"', "sh", ...command], { stdio: ["ignore", "inherit", "inherit", server._handle.fd] });
    if (run.status !== 0) process.exit(1);
  }
});
`;

const directory = mkdtempSync(join(tmpdir(), "event-receiver-restart-"));
const queue = join(directory, "queue.jsonl");
const secretFile = join(directory, "secret");
const receiver: ReceiverUnderTest = { port: 0, output: "" };

const pids = () => receiver.output.matchAll(/^pid (\d+)$/gm).map((match) => Number(match[1])).toArray();
const started = () => receiver.output.match(/listening on/g)?.length ?? 0;
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const queued = () => readFileSync(queue, "utf8").trim().split("\n").map((line) => (JSON.parse(line) as QueueLine).deliveryId);

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const address = probe.address() as AddressInfo;
      probe.close(() => resolve(address.port));
    });
  });
}

before(async () => {
  writeFileSync(secretFile, `${SECRET}\n`);
  receiver.port = await freePort();
  const child = spawn(process.execPath, ["-e", HOLDER, String(receiver.port), process.execPath, RECEIVER, "--port", String(receiver.port), "--secret-file", secretFile, "--queue", queue], { stdio: ["ignore", "pipe", "pipe"] });
  receiver.holder = child;
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { receiver.output += String(chunk); });
  await until("the first receiver", () => started() === 1);
});

after(() => {
  receiver.holder?.kill("SIGKILL");
  killIfRunning(pids().at(-1));
  rmSync(directory, { recursive: true, force: true });
});

function killIfRunning(pid: number | undefined): void {
  if (pid !== undefined && receiver.output.includes(`pid ${pid}`) && isRunning(pid)) process.kill(pid, "SIGKILL");
}

function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

/** Sends deliveries, one every 5 ms, until it is stopped. */
function steadySender() {
  const sent: SentDelivery[] = [];
  const state = { sending: true };
  const loop = (async () => {
    while (state.sending) await sendNext(sent);
  })();
  return { sent, stop: () => { state.sending = false; return loop; } };
}

async function sendNext(sent: SentDelivery[]): Promise<void> {
  const id = `steady-${sent.length}`;
  sent.push({ id, status: deliver(id) });
  await pause(5);
}

function deliver(deliveryId: string, secret = SECRET): Promise<number | string> {
  const { sent, status } = open(deliveryId, secret);
  sent.end(BODY);
  return status;
}

/** The delivery `deliveryId`, signed with `secret`, whose body the caller sends: a new connection each time, as GitHub's are. */
function open(deliveryId: string, secret = SECRET) {
  const signature = `sha256=${createHmac("sha256", secret).update(BODY).digest("hex")}`;
  const sent = request({ host: "127.0.0.1", port: receiver.port, method: "POST", agent: false, timeout: 8000,
    headers: { "x-hub-signature-256": signature, "x-github-delivery": deliveryId, "x-github-event": "pull_request", "content-length": Buffer.byteLength(BODY) } });
  const status = new Promise<number | string>((resolve) => {
    sent.on("response", (response) => { response.resume(); response.on("end", () => resolve(present(response.statusCode, "the HTTP status code of the response"))); });
    sent.on("error", (error: NodeJS.ErrnoException) => resolve(error.code ?? error.message));
    sent.on("timeout", () => sent.destroy(new Error("no answer")));
  });
  return { sent, status };
}

/** Restarts the receiver once `sent` has grown by ten, so requests are under way. */
async function restartUnderLoad(sent: readonly unknown[]): Promise<void> {
  const reached = sent.length + 10;
  await until("requests under way", () => sent.length > reached);
  await restart();
}

/** Ends the running receiver as a unit restart does, and waits for the next to listen on the same socket. */
async function restart(): Promise<void> {
  const next = started() + 1;
  process.kill(present(pids().at(-1), "the process id of the last receiver"), "SIGTERM");
  await until("the next receiver", () => started() === next);
}

async function until(what: string, isMet: WaitCondition): Promise<void> {
  for (let waited = 0; !isMet(); waited += 10) await waitOnce(what, waited);
}

async function waitOnce(what: string, waited: number): Promise<void> {
  assert.ok(waited < 5000, `timed out waiting for ${what}; the receivers said:\n${receiver.output}`);
  await pause(10);
}

test("HEY-414: requests sent while the receiver restarts three times are none refused, and each is queued once", HANDED_OVER, async () => {
  const { sent, stop } = steadySender();
  for (let round = 0; round < 3; round += 1) await restartUnderLoad(sent);
  await stop();
  const statuses = await Promise.all(sent.map(({ status }) => status));
  assert.deepEqual(statuses.filter((status) => status !== 200), []);
  assert.deepEqual(queued().filter((id) => id.startsWith("steady-")).toSorted(compareCodeUnits), sent.map(({ id }) => id).toSorted(compareCodeUnits));
});

test("HEY-414: the restart under load runs on Linux, and says why it is skipped elsewhere", () => {
  const { skip } = HANDED_OVER;
  assert.equal(skip === false, process.platform === "linux", String(skip));
});

test("HEY-414: over the handed socket a wrong signature is 401 and is not queued", async () => {
  assert.equal(await deliver("forged", "another secret"), 401);
  assert.equal(await deliver("genuine"), 200);
  assert.equal(queued().includes("forged"), false);
});

test("HEY-414: a request whose body is still arriving at SIGTERM is answered before the process exits", async () => {
  const slow = open("slow");
  slow.sent.write(BODY.slice(0, 10));
  assert.equal(await deliver("after-slow"), 200, "connections are accepted in order, so the slow one is accepted");
  const next = started() + 1;
  process.kill(present(pids().at(-1), "the process id of the last receiver"), "SIGTERM");
  await pause(300);
  slow.sent.end(BODY.slice(10));
  assert.equal(await slow.status, 200);
  await until("the next receiver", () => started() === next);
});

test("HEY-414: a request that never finishes does not keep a stopped receiver past its 3 seconds", async () => {
  const stuck = open("stuck");
  stuck.sent.write(BODY.slice(0, 10));
  assert.equal(await deliver("after-stuck"), 200);
  const at = Date.now();
  await restart();
  assert.ok(Date.now() - at >= 2900, "it waited for the request");
  assert.ok(Date.now() - at < 4800, "and no longer");
  assert.notEqual(await stuck.status, 200);
  stuck.sent.destroy();
});
