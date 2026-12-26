// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the status page is a local server; nothing reaches GitHub
/** The status fetch as the gate starts it, a process of its own. The reading of its answer is in `work-gate-github-incident.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { startGithubStatus, GITHUB_STATUS_TIMEOUT_MS } from "../../work-gate/causes/org-health-github-incident.ts";
import { summary } from "./work-gate-github-incident.test.support.ts";
import type { ServedPage, StaleReadingCase, StatusPageCase, StatusReading } from "./work-gate-github-incident.e2e.types.ts";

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
