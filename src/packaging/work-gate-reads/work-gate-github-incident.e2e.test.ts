/** The status fetch as the gate starts it, a process of its own. The reading of its answer is in `work-gate-github-incident.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Readable } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EndStarter, HeldCase, HeldCheck, HeldPage } from "./work-gate-github-incident.e2e.types.ts";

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
