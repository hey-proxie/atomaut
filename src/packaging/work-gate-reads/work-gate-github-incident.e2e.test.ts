/** The status fetch as the gate starts it, a process of its own. The reading of its answer is in `work-gate-github-incident.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { startGithubStatus, GITHUB_STATUS_TIMEOUT_MS } from "../../work-gate/causes/org-health-github-incident.ts";
import { summary } from "./work-gate-github-incident.test.support.ts";
import type { HeldPage, ServedPage, StaleReadingCase, StatusPageCase, StatusReading } from "./work-gate-github-incident.e2e.types.ts";

/**
 * The status page, on a thread of its own: `settle()` blocks the gate's own thread until the bound, so a server on the test's thread could never answer it.
 * The real shape keeps the fetch itself a separate process, which is what each test here starts, precisely so the gate's synchronous reads do not stand in its way.
 */
const SERVER = `const { createServer } = require("node:http");
const { parentPort, workerData } = require("node:worker_threads");
const [body, delay] = workerData;
const server = createServer((_req, res) => setTimeout(() => res.end(body), delay)).listen(0, "127.0.0.1", () => parentPort.postMessage(server.address().port));`;
const serve = (body: string, delayMs = 0) => new Promise<ServedPage>((done) => {
  const page = new Worker(SERVER, { eval: true, workerData: [body, delayMs] });
  page.once("message", (port) => done({ url: `http://127.0.0.1:${port}/summary.json`, stop: () => void page.terminate() }));
});

function assertSlowPageReadsUnknown({ url, directory }: StatusPageCase) {
  assert.equal(GITHUB_STATUS_TIMEOUT_MS, 3000);
  const began = performance.now();
  const status = startGithubStatus({ url, timeoutMs: 300, file: join(directory, "status.json") });
  const firstRead = performance.now() - began;
  assert.ok(firstRead < 250, `starting the fetch took ${Math.round(firstRead)} ms; it must not wait for the page`);
  const reading = status.settle() as StatusReading;
  assert.equal(reading.state, "unknown", "no answer by the bound is unknown, never a hold");
  assert.ok(performance.now() - began < 1500, "and it did not wait for the 2 s answer");
}

test("DONE-WHEN 5: the bound is 3 s, and a status page that takes longer starts WITHOUT delaying the first read and reads UNKNOWN at its bound", async () => {
  const { url, stop } = await serve(summary(), 2000);
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  try {
    assertSlowPageReadsUnknown({ url, directory });
  } finally {
    stop();
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertFastPageRead({ url, directory }: StatusPageCase) {
  const status = startGithubStatus({ url, timeoutMs: 3000, file: join(directory, "status.json") });
  const reading = status.settle() as StatusReading;
  assert.equal(reading.state, "incident");
  assert.equal(reading.name, "Incident with Actions");
  assert.equal(typeof reading.wallMs, "number");
  assert.ok((reading.wallMs ?? Infinity) < 1000, `the call took ${reading.wallMs} ms`);
}

test("a fast status page is read by the child while the gate does its own reads, and the wall of the call comes back as a number", async () => {
  const { url, stop } = await serve(summary());
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  try {
    assertFastPageRead({ url, directory });
  } finally {
    stop();
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertStaleReadingNeverStands({ url, stop, file }: StaleReadingCase) {
  const first = startGithubStatus({ url, timeoutMs: 3000, file });
  assert.equal((first.settle() as StatusReading).state, "clear");
  const stale = readFileSync(file, "utf8");
  stop();
  const second = startGithubStatus({ url: "http://127.0.0.1:1/unreachable", timeoutMs: 300, file });
  assert.equal((second.settle() as StatusReading).state, "unknown", `an old answer (${stale.slice(0, 30)}...) must not stand in for a refused one`);
}

test("a reading left by an EARLIER tick is never this tick's: the file is matched to the tick that asked for it", async () => {
  const { url, stop } = await serve(summary({ actions: "operational", extra: { incidents: [] } }));
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  const file = join(directory, "status.json");
  try {
    assertStaleReadingNeverStands({ url, stop, file });
  } finally {
    stop();
    rmSync(directory, { recursive: true, force: true });
  }
});

/** A second call reuses the first one's path, so the first one's file must be out of the way. */
test("two calls on one file each read their own answer", async () => {
  const { url, stop } = await serve(summary());
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  const file = join(directory, "status.json");
  try {
    for (const call of ["first", "second"]) {
      assert.equal((startGithubStatus({ url, timeoutMs: 3000, file }).settle() as StatusReading).state, "incident", `the ${call} call`);
    }
  } finally {
    stop();
    rmSync(directory, { recursive: true, force: true });
  }
});

/** A page that takes the request and answers only when the test says. It runs on the test's thread, so no test that calls `settle()` can use it. */
const holdingPage = () => new Promise<HeldPage>((done) => {
  const server = createServer();
  const request = once(server, "request").then(([, response]) => response as ServerResponse);
  server.listen(0, "127.0.0.1", () => done({
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/summary.json`,
    request,
    stop: () => { server.closeAllConnections(); server.close(); },
  }));
});

const STATUS_MODULE = new URL("../../work-gate/cause-parts/github-status-reading.ts", import.meta.url).href;

/** A program that starts the status call and exits, without collecting it, when anything arrives on its stdin. */
const STARTER = `import { startGithubStatus } from ${JSON.stringify(STATUS_MODULE)};
const [url, file] = process.argv.slice(1);
startGithubStatus({ url, timeoutMs: 60000, file });
process.stdin.once("data", () => process.exit(0));`;

test("HEY-488: the status child ends with the program that started it", async () => {
  const page = await holdingPage();
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  const starter = spawn(process.execPath, ["--input-type=module", "-e", STARTER, page.url, join(directory, "status.json")], { stdio: ["pipe", "ignore", "inherit"] });
  try {
    const response = await page.request;
    const closed = once(response, "close", { signal: AbortSignal.timeout(10_000) });
    starter.stdin?.write("exit\n");
    await assert.doesNotReject(closed, "the status child still held its connection after its parent was told to exit");
  } finally {
    starter.kill("SIGKILL");
    page.stop();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("HEY-488: the status child writes to no path, so it adds nothing to a folder made where its answer's was", async () => {
  const page = await holdingPage();
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  const started: ChildProcess[] = [];
  const keeping = ((...words: Parameters<typeof spawn>) => {
    const child = spawn(...words);
    started.push(child);
    return child;
  }) as typeof spawn;
  try {
    startGithubStatus({ url: page.url, timeoutMs: 60_000, file: join(directory, "status.json"), spawnWorker: keeping });
    const response = await page.request;
    rmSync(directory, { recursive: true });
    mkdirSync(directory);
    const exited = once(started[0] as ChildProcess, "exit");
    response.end(summary());
    assert.deepEqual(await exited, [0, null]);
    assert.deepEqual(readdirSync(directory), []);
  } finally {
    started[0]?.kill("SIGKILL");
    page.stop();
    rmSync(directory, { recursive: true, force: true });
  }
});
