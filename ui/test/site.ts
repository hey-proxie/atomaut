/**
 * A page check reads the build, not the source, so it refuses before anything starts when `dist/` is missing, and says which command makes it.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import { type Browser, chromium } from "playwright-core";

import type { Site, TextReader } from "./site.types.ts";

/** The package's directory, `ui/`. */
export const UI_ROOT = fileURLToPath(new URL("../", import.meta.url));

const STARTUP_MS = 30_000;
/** Under the 30 seconds a test has (`testTimeout` in `rstest.config.ts`), so a page wait fails first, with Playwright's message, which names the selector or the address. */
const PAGE_WAIT_MS = 20_000;
const POLL_MS = 100;
/** The longest one ask of the server is waited on, so that one it never answers is asked again and does not use up `STARTUP_MS`. */
const ASK_MS = 5000;
const STOP_MS = 5000;
const MS_PER_SECOND = 1000;

/** Serves `dist/` with `astro preview` on a free port. REFUSES, before it starts anything, when there is no build. */
export async function startSite(): Promise<Site> {
  requireBuild();
  return servePreview(await freePort());
}

async function servePreview(port: number): Promise<Site> {
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [`${UI_ROOT}node_modules/astro/bin/astro.mjs`, "preview", "--ignore-lock", "--host", "127.0.0.1", "--port", String(port)], { cwd: UI_ROOT, stdio: ["ignore", "ignore", "pipe"] });
  const stderr = collectText(child.stderr);
  const stop = () => stopProcess(child);
  await awaitAnswerOrStop(origin, stderr, stop);
  return { origin, stop };
}

/** What `stream` has said so far, read each time it is called. */
function collectText(stream: Readable): TextReader {
  let text = "";
  stream.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
  return () => text;
}

/** Ends `child` with SIGTERM, then SIGKILL after `STOP_MS`, and resolves once it has exited. */
function stopProcess(child: ChildProcess): Promise<void> {
  return new Promise<void>((done) => {
    if (child.exitCode !== null) return done();
    const timer = setTimeout(() => child.kill("SIGKILL"), STOP_MS);
    child.once("exit", () => { clearTimeout(timer); done(); });
    child.kill("SIGTERM");
  });
}

/** Waits for `origin` to answer; when it never does, calls `stop` before passing on the failure, which quotes `stderr`. */
async function awaitAnswerOrStop(origin: string, stderr: TextReader, stop: Site["stop"]): Promise<void> {
  try {
    await waitUntilAnswering(origin, stderr);
  } catch (error) {
    await stop();
    throw error;
  }
}

/** Polls `origin` for at most `limitMs`. REFUSES after that, quoting `stderr`, also when a server took the connection and never answered. */
export async function waitUntilAnswering(origin: string, stderr: TextReader, limitMs: number = STARTUP_MS): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    if (await isTicketsAnswering(origin, Math.min(ASK_MS, deadline - Date.now()))) return;
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  throw new Error(`astro preview did not answer at ${origin} within ${limitMs / MS_PER_SECOND} seconds: ${stderr().trim()}`);
}

/** True once `origin` answers on `/tickets`; false while it is not listening yet, and when it gives no answer in `limitMs`. */
async function isTicketsAnswering(origin: string, limitMs: number): Promise<boolean> {
  try {
    const answer = await fetch(`${origin}/tickets`, { signal: AbortSignal.timeout(Math.max(1, limitMs)) });
    return answer.ok;
  } catch {
    return false;
  }
}

/** A port nothing answers on, found by binding port 0 and letting it go. */
export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address !== null ? done(address.port) : fail(new Error("no port was bound"))));
    });
  });
}

/**
 * REFUSES, naming the command that makes it, when `distribution` does not hold a build.
 * @param distribution the folder the build is in
 */
export function requireBuild(distribution: string = `${UI_ROOT}dist`): void {
  if (!existsSync(`${distribution}/index.html`)) throw new Error(`${distribution} holds no build: run \`pnpm ui:build\` first`);
}

/**
 * The headless Chromium `playwright-core` is pinned to, the build `onboard` and `doctor` install (A11-151). A wait in any of its pages ends after `PAGE_WAIT_MS`
 * unless the test gives its own: `browser.newPage` makes its context through `newContext`, so setting it there covers both.
 */
export async function launchBrowser(): Promise<Browser> {
  const browser = await chromium.launch({ headless: true });
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await newContext(options);
    context.setDefaultTimeout(PAGE_WAIT_MS);
    return context;
  };
  return browser;
}
