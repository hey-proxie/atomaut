/**
 * Nothing here touches a real instance, key or port: the board, the stand-in instance and the key are all throwaway.
 */
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { type Browser, chromium, type Page } from "playwright-core";

import { HOST_FILE_ENV } from "../../src/ticket-mode/jobserver/ticket-state-directory.ts";
import { pairingCode } from "../../src/ticket-mode/remote-access/pair-command.ts";
import { readTicketSettings } from "../../src/ticket-mode/settings/host-file-reading.ts";
import { captureHost, HERDR_STUB } from "../../src/ticket-mode/ui-server/capture.ts";
import type { Answer, Board, Holds, PaneReader, Running, StartedBoard } from "./board-restart-check.types.ts";

const CHECKOUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BOARD_KEY = "0123456789abcdef".repeat(3);
const TERMINAL = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";
/** Longer than one poll of the board page, so the tab sees the instance as down. */
const POLL_WAIT_MS = 6500;
const BOARD_WAIT_MS = 30_000;

const listen = (server: Server, port: number): Promise<void> => new Promise((done) => { server.listen(port, "127.0.0.1", done); });
const close = (server: Server): Promise<void> => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); });
const sleep = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

/** What the tab shows: the Reconnecting line, the red banner's message, and the href of the run's Talk to it link (the header's), decoded, or empty when the page draws none.
 *
 * @param page the run's tab
 */
const shown = (page: Page) => page.evaluate(() => {
  const talk = [...document.querySelectorAll("a")].find((link) => link.textContent.trim() === "Talk to it");
  return {
    reconnecting: document.querySelector(".reconnecting-note")?.textContent ?? "",
    error: document.querySelector("[role=alert]")?.textContent ?? "",
    link: decodeURIComponent(talk?.href ?? ""),
  };
});

const checks: string[] = [];

async function main(directory: string): Promise<void> {
  const [port, uiPort] = [await freePort(), await freePort()];
  const instance = instanceAnswering(() => "w1:p1");
  await listen(instance, port);
  const { ui, hostPath } = await startBoard(directory, port, uiPort);
  const browser = await chromium.launch({ headless: true });
  await checkThenShutDown({ browser, ui, instance }, { hostPath, port, uiPort });
}

async function checkThenShutDown(running: Running, board: Board): Promise<void> {
  try {
    await checkAcrossRestart(running, board);
  } finally {
    await shutDown(running);
  }
}

async function checkAcrossRestart({ browser, instance }: Running, { hostPath, port, uiPort }: Board): Promise<void> {
  const page = await openRunPage(browser, hostPath, uiPort);
  await checkBeforeRestart(page);
  await checkWhileDown(page, instance);
  const restarted = instanceAnswering(() => "w2:p1");
  await listen(restarted, port);
  await checkAfterRestart(page);
  await close(restarted);
}

/** A paired Chromium on the run's page of the throwaway board at `uiPort`, whose host file is `hostPath`, once `browser` draws its link. */
async function openRunPage(browser: Browser, hostPath: string, uiPort: number): Promise<Page> {
  const session = await pairedSession(hostPath, uiPort);
  const context = await browser.newContext();
  await context.addCookies([{ name: session[1], value: session[2], url: `http://127.0.0.1:${uiPort}` }]);
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${uiPort}/runs/T-1`);
  await page.getByRole("link", { name: "Talk to it" }).waitFor({ state: "attached" });
  return page;
}

async function pairedSession(hostPath: string, uiPort: number): Promise<RegExpExecArray> {
  const { code } = await pairingCode(readTicketSettings({ [HOST_FILE_ENV]: hostPath }, undefined, dirname(hostPath)));
  const paired = await fetch(`http://127.0.0.1:${uiPort}/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  const session = /^(ticket_session)=([^;]+)/.exec(paired.headers.getSetCookie()[0] ?? "");
  if (session === null || !paired.ok) throw new Error(`the throwaway board did not pair (${paired.status})`);
  return session;
}

async function checkBeforeRestart(page: Page): Promise<void> {
  const before = await shown(page);
  expectThat("the run's page draws its Talk to it link on its pane", before.link, (link) => link.includes("pane=w1%3Ap1"));
  expectThat("and shows no red and no Reconnecting line", before, ({ error, reconnecting }) => error === "" && reconnecting === "");
}

/** The tab behind `page` goes to the background and `instance` stops for longer than one poll, as it does in a restart. */
async function checkWhileDown(page: Page, instance: Server): Promise<void> {
  const other = await page.context().newPage();
  await other.bringToFront();
  await close(instance);
  await sleep(POLL_WAIT_MS);
  const down = await shown(page);
  expectThat("while the instance is down the tab says Reconnecting…", down, ({ reconnecting }) => reconnecting === "Reconnecting…");
  expectThat("and shows no red", down, ({ error }) => error === "");
}

/** Coming back to the tab: the window of `page` is focused, with no reload. */
async function checkAfterRestart(page: Page): Promise<void> {
  await focusAndAwaitNewPane(page);
  const after = await shown(page);
  expectThat("back at the tab, Reconnecting is gone and there is no red", after, ({ error, reconnecting }) => error === "" && reconnecting === "");
  expectThat("and the run's Talk to it link points at the pane it has now", after.link, (link) => link.includes("pane=w2%3Ap1"));
}

async function focusAndAwaitNewPane(page: Page): Promise<void> {
  await page.bringToFront();
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await waitForNewPane(page);
}

/**
 * Waits until the page shows no red and the Talk to it link points at the new pane; the check after this says what it shows if it never does.
 * @param page the run's tab
 */
async function waitForNewPane(page: Page): Promise<void> {
  try {
    await page.waitForFunction(() => {
      const talk = [...document.querySelectorAll("a")].find((link) => link.textContent.trim() === "Talk to it");
      return document.querySelector("[role=alert]") === null && /pane=w2/.test(decodeURIComponent(talk?.href ?? ""));
    }, undefined, { timeout: POLL_WAIT_MS });
  } catch {
    return;
  }
}

async function shutDown({ browser, ui, instance }: Running): Promise<void> {
  await browser.close();
  ui.kill("SIGTERM");
  await closeIfOpen(instance);
}

/** Closes `instance`, which may already be closed by the check. */
async function closeIfOpen(instance: Server): Promise<void> {
  try {
    await close(instance);
  } catch {
    return;
  }
}

function expectThat<T>(label: string, got: T, isMet: Holds<T>): void {
  const isOk = isMet(got);
  checks.push(`${isOk ? "PASS" : "FAIL"}: ${label}${isOk ? "" : ` (got ${JSON.stringify(got)})`}`);
  if (!isOk) throw new Error(`${label}: got ${JSON.stringify(got)}`);
}

/**
 * The throwaway host file, board key and herdr stub in `directory`, and the board page started from them.
 *
 * @param directory the throwaway folder the files are written in
 * @param port the port of the stand-in instance the board page proxies to
 * @param uiPort the port the board page listens on
 */
async function startBoard(directory: string, port: number, uiPort: number): Promise<StartedBoard> {
  const hostPath = writeThrowawayFiles(directory, port, uiPort);
  const environment = { ...process.env, [HOST_FILE_ENV]: hostPath, XDG_CONFIG_HOME: join(directory, "xdg"), PATH: `${join(directory, "stub")}${delimiter}${process.env.PATH ?? ""}` };
  const ui = spawn(process.execPath, [join(CHECKOUT, "src", "bin.ts"), "ticket:ui", "--no-open"], { env: environment, stdio: "ignore" });
  await waitForBoard(uiPort);
  return { ui, hostPath };
}

function writeThrowawayFiles(directory: string, port: number, uiPort: number): string {
  const stateDirectory = join(directory, "state");
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  mkdirSync(join(directory, "stub"), { recursive: true });
  const hostPath = join(directory, "host.json");
  const host = captureHost({ checkout: CHECKOUT, stateDir: stateDirectory, binDir: join(directory, "bin"), port, uiPort, keyPath: join(directory, "linear-key") });
  writeFileSync(hostPath, JSON.stringify(host), { mode: 0o600 });
  writeFileSync(join(directory, "linear-key"), "placeholder\n", { mode: 0o600 });
  writeFileSync(join(stateDirectory, "tickets", "board.key"), `${BOARD_KEY}\n`, { mode: 0o600 });
  writeHerdrStub(directory);
  return hostPath;
}

function writeHerdrStub(directory: string): void {
  writeFileSync(join(directory, "stub", "herdr"), HERDR_STUB);
  chmodSync(join(directory, "stub", "herdr"), 0o755);
}

async function waitForBoard(uiPort: number): Promise<void> {
  const until = Date.now() + BOARD_WAIT_MS;
  while (Date.now() < until && !(await isBoardUp(uiPort))) await sleep(100);
}

/** Whether the board page answers at `uiPort` yet. */
async function isBoardUp(uiPort: number): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${uiPort}/`);
    return true;
  } catch {
    return false;
  }
}

/**
 * The stand-in instance: the answers the board's page reads, with the one run on the pane `pane()` names now.
 *
 * @param pane the pane the run is on, read again at each answer
 */
function instanceAnswering(pane: PaneReader): Server {
  const answers = instanceAnswers(pane);
  return createServer((request, response) => {
    const answer = answers[request.url ?? ""];
    response.writeHead(answer === undefined ? 404 : 200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(answer === undefined ? { error: `no route ${request.url}` } : answer()));
  });
}

function instanceAnswers(pane: PaneReader): Record<string, Answer> {
  const entry = () => ({ ticket: { key: "T-1", title: "a run", url: "" }, repos: [], model: "opus", effort: "high", queuedAt: 1, phase: "running", startedAt: 3, workspace: pane().split(":", 1)[0], pane: pane() });
  return {
    "/api/config": () => ({ models: ["opus"], efforts: ["high"], max: 3, terminal: TERMINAL, choice: { model: "opus", effort: "high" } }),
    "/api/queue": () => ({ entries: [entry()], max: 3, paused: true, pulls: {} }),
    "/api/tickets": () => [],
    "/api/parents": () => [],
  };
}

/** A free port on 127.0.0.1, found by binding port 0 and letting it go. */
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer().once("error", fail).listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address !== null ? done(address.port) : fail(new Error("no port was bound"))));
    });
  });
}

const directory = mkdtempSync(join(tmpdir(), "atomaut-restart-check-"));
try {
  await main(directory);
  process.stdout.write(`${checks.join("\n")}\n`);
} catch (error) {
  process.stderr.write(`${checks.join("\n")}\nFAIL: ${Error.isError(error) ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
