// @ts-check
/**
 * The real dependencies of a capture: this checkout, the environment, the machine's Chromium, a throwaway directory, free ports and child processes.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Readable } from "node:stream";

import { type Browser,chromium } from "playwright-core";

import { TOOL_ROOT } from "../../install/paths.ts";
import { chromiumReport } from "../../install/programs/chromium.ts";
import { stopChild } from "../../lib/processes/stop-child.ts";
import type { CaptureDependencies, PackageManifest, ReadText, Running, Shot } from "../capture-command.types.ts";
import { saveQueue } from "../queue-store/queue.ts";
import { readQueueAt } from "../queue-store/read.ts";
import { CaptureRefusalError } from "../ui-server/capture.ts";
import { buildCandidates, findBuild } from "../ui-server/ui-build.ts";

/** How long a child may take to stop after its SIGTERM before it is killed. */
const STOP_MS = 5000;

/** The real dependencies: this checkout, the environment, the machine's Chromium, a throwaway directory, free ports and the real children. */
export function defaultCaptureDependencies(): CaptureDependencies {
  return { ...checkoutDependencies(), ...machineDependencies(), ...processDependencies() };
}

function checkoutDependencies(): Pick<CaptureDependencies, "checkout" | "workingCheckout" | "note"> {
  return {
    checkout: TOOL_ROOT,
    workingCheckout: () => checkoutAround(process.cwd()),
    note: (line) => process.stderr.write(`ticket:capture: ${line}\n`),
  };
}

function machineDependencies(): Pick<CaptureDependencies, "env" | "chromium" | "build" | "tmp" | "copyQueue" | "remove"> {
  return {
    env: process.env,
    chromium: () => chromiumReport(),
    build: () => findBuild(buildCandidates()),
    tmp: () => mkdtempSync(join(tmpdir(), "agent-org-capture-")),
    copyQueue,
    remove: (directory) => rmSync(directory, { recursive: true, force: true }),
  };
}

function processDependencies(): Pick<CaptureDependencies, "freePort" | "spawn" | "listening" | "request" | "shoot" | "now" | "sleep"> {
  return {
    freePort: realFreePort,
    spawn: realSpawn,
    listening: isListeningOnPort,
    request: fetch,
    shoot: shootWithPlaywright,
    now: () => Date.now(),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  };
}

/**
 * The root of the atomaut checkout `from` is in: the nearest folder, from `from` up, that holds this command's source and a `package.json` named `atomaut`. Null when there is none.
 * A `package.json` beside the source that cannot be parsed throws, so a checkout in the middle of a merge is never passed over in silence.
 * @param from the folder to look up from
 */
export function checkoutAround(from: string): string | null {
  for (let directory = resolve(from); ; directory = dirname(directory)) {
    if (isCheckout(directory)) return directory;
    if (directory === dirname(directory)) return null;
  }
}

/**
 * Whether `directory` is the root of an atomaut checkout.
 * @param directory the folder to look at
 */
function isCheckout(directory: string): boolean {
  const manifest = join(directory, "package.json");
  if (!existsSync(join(directory, "src", "ticket-mode", "capture-command.ts")) || !existsSync(manifest)) return false;
  return (JSON.parse(readFileSync(manifest, "utf8")) as PackageManifest).name === "atomaut";
}

/**
 * Writes the queue of the board whose `queue.json` is `from`, whole, into the one file `to`. REFUSES when there is no such file: an empty board would be captured in its place.
 * @param from the board's `queue.json`
 * @param to the file in the throwaway state directory to write the queue into
 */
export function copyQueue(from: string, to: string): void {
  if (!existsSync(from)) throw new CaptureRefusalError(`there is no queue file ${from}`);
  saveQueue(to, readQueueAt(from, 1));
}

/** Opens `shot` in a headless browser: the paired cookie, the size as the viewport, the section drawn, and the screenshot at that size. */
export async function shootWithPlaywright(shot: Shot): Promise<void> {
  await using browser = await chromium.launch({ headless: true });
  await shootInBrowser(browser, shot);
}

async function shootInBrowser(browser: Browser, shot: Shot): Promise<void> {
  const context = await browser.newContext({ viewport: shot.size });
  await context.addCookies([{ name: shot.cookie.name, value: shot.cookie.value, url: shot.origin }]);
  const page = await context.newPage();
  await page.goto(shot.url);
  await page.waitForSelector(shot.ready);
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: shot.path });
}

/**
 * A child process whose stderr is kept. It is stopped by `stopChild`: SIGTERM, SIGKILL after `STOP_MS`, resolved once it has exited.
 * @param file the program to run
 * @param commandArguments the arguments it is run with
 * @param environment the environment it runs with
 */
function realSpawn(file: string, commandArguments: string[], environment: Record<string, string>): Running {
  const child = spawn(file, commandArguments, { env: environment, stdio: ["ignore", "ignore", "pipe"] });
  const readStderr = textOf(child.stderr);
  let isExited = false;
  child.once("exit", () => { isExited = true; });
  return {
    stderr: readStderr,
    exited: () => isExited,
    kill: () => { if (!isExited) child.kill("SIGTERM"); },
    stop: () => stopChild(child, STOP_MS),
  };
}

/** The text `stream` has written so far, read each time the returned function is called. */
function textOf(stream: Readable): ReadText {
  let text = "";
  stream.on("data", (chunk: Buffer) => {
    text += chunk.toString("utf8");
  });
  return () => text;
}

/** Whether something accepts a connection on 127.0.0.1:`port`. */
function isListeningOnPort(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.once("connect", () => { socket.destroy(); done(true); });
    socket.once("error", () => done(false));
  });
}

/** A port nothing answers on, found by binding port 0 and letting it go. */
function realFreePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address !== null ? done(address.port) : fail(new Error("no port was bound"))));
    });
  });
}
