/** The status fetch as the gate starts it, a process of its own. The reading of its answer is in `work-gate-github-incident.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Readable } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { startGithubStatus, GITHUB_STATUS_TIMEOUT_MS } from "../../work-gate/causes/org-health-github-incident.ts";
import { summary } from "./work-gate-github-incident.test.support.ts";
import type { EndStarter, HeldCase, HeldCheck, HeldPage, ServedPage, StaleReadingCase, StatusPageCase, StatusReading } from "./work-gate-github-incident.e2e.types.ts";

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

function assertEveryCallReadsItsOwnAnswer({ url, file }: StaleReadingCase) {
  for (const call of ["first", "second"]) {
    assert.equal((startGithubStatus({ url, timeoutMs: 3000, file }).settle() as StatusReading).state, "incident", `the ${call} call`);
  }
}

test("two calls on one file each read their own answer", async () => {
  const { url, stop } = await serve(summary());
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  try {
    assertEveryCallReadsItsOwnAnswer({ url, stop, file: join(directory, "status.json") });
  } finally {
    stop();
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertEarlierCallKeepsItsAnswer({ url, file }: StaleReadingCase) {
  const earlier = startGithubStatus({ url, timeoutMs: 3000, file });
  startGithubStatus({ url: "http://127.0.0.1:1/unreachable", timeoutMs: 300, file });
  assert.equal((earlier.settle() as StatusReading).state, "incident", "a later call on the same file took the earlier call's answer");
}

test("HEY-488: a call started before another is settled still reads its own answer", async () => {
  const { url, stop } = await serve(summary());
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  const file = join(directory, "status.json");
  try {
    assertEarlierCallKeepsItsAnswer({ url, stop, file });
  } finally {
    stop();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("HEY-488: a worker that cannot be started reads unknown at once, and says why", () => {
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  const refusing = (() => {
    throw new Error("no more processes");
  }) as unknown as typeof spawn;
  try {
    const status = startGithubStatus({ file: join(directory, "status.json"), spawnWorker: refusing });
    assert.deepEqual(status.settle(), { state: "unknown", why: "the worker could not start (no more processes)" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** Stands in for the child and the clock: half the answer is in `file` at the first read, and the rest arrives before the second. */
function assertAnswerInTwoPiecesIsRead(file: string) {
  const unwritten: string[] = [];
  const halfAnswering = ((_node: string, words: string[]) => {
    const answer = JSON.stringify({ token: words.at(-1), status: 200, body: summary() });
    appendFileSync(file, answer.slice(0, 20));
    unwritten.push(answer.slice(20));
    return { on: () => {}, unref: () => {}, kill: () => true };
  }) as unknown as typeof spawn;
  const clock = () => {
    if (unwritten.length > 0 && readFileSync(file, "utf8") !== "") appendFileSync(file, unwritten.pop() as string);
    return 0;
  };
  const status = startGithubStatus({ file, spawnWorker: halfAnswering, nowMs: clock });
  assert.equal((status.settle() as StatusReading).state, "incident");
}

test("HEY-488: an answer that is only part written at one read is read whole at the next", () => {
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  const file = join(directory, "status.json");
  try {
    assertAnswerInTwoPiecesIsRead(file);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** Runs `check` against a held page and an empty folder for the answer, and removes both whatever `check` did. */
async function withHeldPage<T>(check: HeldCheck<T>): Promise<T> {
  const page = await holdingPage();
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  const children: ChildProcess[] = [];
  try {
    return await check({ page, directory, children });
  } finally {
    release({ page, directory, children });
  }
}

/** A page that takes the request and answers only when the test says. It runs on the test's thread, so no test that calls `settle()` can use it. */
async function holdingPage(): Promise<HeldPage> {
  const server = createServer();
  const request = once(server, "request") as Promise<[IncomingMessage, ServerResponse]>;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const stop = () => {
    server.closeAllConnections();
    server.close();
  };
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/summary.json`, request, stop };
}

function release({ page, directory, children }: HeldCase): void {
  for (const child of children) child.kill("SIGKILL");
  page.stop();
  rmSync(directory, { recursive: true, force: true });
}

const STATUS_MODULE = new URL("../../work-gate/cause-parts/github-status-reading.ts", import.meta.url).href;

/** A program that starts the status call, says its child's pid, and exits without collecting it when anything arrives on its stdin. */
const STARTER = `import { spawn } from "node:child_process";
import { startGithubStatus } from ${JSON.stringify(STATUS_MODULE)};
const [url, file] = process.argv.slice(1);
const reporting = (_node, words, options) => {
  const child = spawn(process.execPath, words, options);
  console.log(child.pid);
  return child;
};
startGithubStatus({ url, timeoutMs: 60000, file, spawnWorker: reporting });
process.stdin.once("data", () => process.exit(0));`;

/**
 * Whether the status child closed its connection once `end` had ended its parent; the deadline is far inside the child's own 60 s limit.
 * It asks `page` for that connection, gives the answer's file a place in `directory`, and adds the parent to `children` so it is killed afterwards.
 */
async function connectionAfterStarterEnds({ page, directory, children }: HeldCase, end: EndStarter): Promise<"closed" | "still open"> {
  const starter = spawn(process.execPath, ["--input-type=module", "-e", STARTER, page.url, join(directory, "status.json")], { stdio: ["pipe", "pipe", "inherit"] });
  children.push(starter);
  const said = once(starter.stdout as Readable, "data");
  const [, response] = await page.request;
  const closed = once(response, "close", { signal: AbortSignal.timeout(10_000) });
  end(starter, Number(await said));
  return await connectionState(closed);
}

async function connectionState(closed: Promise<unknown>): Promise<"closed" | "still open"> {
  try {
    await closed;
    return "closed";
  } catch {
    return "still open";
  }
}

/**
 * Stops the child at `childPid`, then tells `starter` to exit. A stopped child reads nothing, so it cannot see its parent go: only the parent's own
 * kill ends it.
 */
const exitWithChildStopped: EndStarter = (starter, childPid) => {
  process.kill(childPid, "SIGSTOP");
  starter.stdin?.write("exit\n");
};

test("HEY-488: a parent that exits kills its status child, even one that cannot act for itself", async () => {
  const connection = await withHeldPage((given) => connectionAfterStarterEnds(given, exitWithChildStopped));
  assert.equal(connection, "closed", "the status child outlived the parent that was told to exit");
});

for (const signal of ["SIGTERM", "SIGINT", "SIGKILL"] as const) {
  test(`HEY-488: the status child ends when ${signal} kills the program that started it`, async () => {
    const connection = await withHeldPage((given) => connectionAfterStarterEnds(given, (starter) => starter.kill(signal)));
    assert.equal(connection, "closed", `the status child outlived the parent that ${signal} killed`);
  });
}

/**
 * Swaps `directory`, the answer's folder, for an empty one while the child waits for `page`, and reads the folder once the child has ended.
 * The child is added to `children` so it is killed afterwards.
 */
async function replacedFolderAfterAnswer({ page, directory, children }: HeldCase) {
  const keeping = ((_node: string, words: string[], options: SpawnOptions) => {
    const child = spawn(process.execPath, words, options);
    children.push(child);
    return child;
  }) as unknown as typeof spawn;
  startGithubStatus({ url: page.url, timeoutMs: 60_000, file: join(directory, "status.json"), spawnWorker: keeping });
  const [, response] = await page.request;
  rmSync(directory, { recursive: true });
  mkdirSync(directory);
  const exited = once(children[0] as ChildProcess, "exit");
  response.end(summary());
  return { exit: await exited, left: readdirSync(directory) };
}

test("HEY-488: the status child writes to no path, so it adds nothing to a folder made where its answer's was", async () => {
  assert.deepEqual(await withHeldPage(replacedFolderAfterAnswer), { exit: [0, null], left: [] });
});
