#!/usr/bin/env node
// @ts-check
/**
 * Nothing here touches a real instance: the key, state, ports and config directory it uses are all throwaway ones.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:capture -- capture one route of the board at a size, as a PNG: a throwaway instance and board on free ports, paired, captured, and removed
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { createConnection, createServer } from "node:net";
import { delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Readable } from "node:stream";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { stopChild } from "../lib/stop-child.ts";
import { chromiumProblems, chromiumReport } from "../install/programs/chromium.ts";
import { TOOL_ROOT } from "../install/paths.ts";
import { saveQueue } from "./queue-store/queue.ts";
import { readQueueAt } from "./queue-store/read.ts";
import { pairingCode } from "./pair-command.ts";
import { buildCandidates, findBuild } from "./ui-server/ui-build.ts";
import { HOST_FILE_ENV, readTicketSettings } from "./settings/settings.ts";
import { CaptureRefusal, DEFAULT_SIZE, HERDR_STUB, captureHost, captureName, parseRoute, parseSize, READY_SELECTOR, routeAddress } from "./ui-server/capture.ts";
import type { CaptureArguments, CaptureDependencies, CaptureRequest, DirectoryTest, PackageManifest, PortWait, ReadText, RemovesExitCleanup, Running, SessionCookie, Shot, StartedBoard, Throwaway, ThrowawayFacts } from "./capture-command.types.ts";
import type { TicketSettings } from "./settings/index.types.ts";

/** How long each child may take to answer on its port before the capture is refused, with what it printed. */
const START_MS = 30_000;
const POLL_MS = 100;
/** How long a child may take to stop after its SIGTERM before it is killed. */
const STOP_MS = 5_000;

/** The Linear key the throwaway tracker reads: a placeholder, never a real key. */
const PLACEHOLDER_KEY = "capture-placeholder\n";





/** Whether `path` is an existing folder. */
const isExistingDirectory = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();

/**
 * The last lines a child printed, for a refusal to name, or what it printed nothing.
 * @param child the child whose stderr is read
 */
const lastLines = (child: Running): string => child.stderr().trim().split("\n").slice(-3).join(" | ") || "it printed nothing";

function runFromCommandLine(): void {
  refuseUnknownFlags(["--size", "--out", "--queue"], { entry: import.meta.url, command: "atomaut ticket:capture" });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(128 + constants.signals[signal]));
  const { values, positionals } = parseArgs({ options: { size: { type: "string" }, out: { type: "string" }, queue: { type: "string" } }, allowPositionals: true });
  if (positionals.length !== 1) failCapture("name one route, such as /settings: atomaut ticket:capture /settings --size 1280x800 --out <file-or-dir>");
  captureFromArguments({ route: positionals[0], size: values.size, out: values.out, queue: values.queue });
}

function captureFromArguments(commandArguments: CaptureArguments): void {
  try {
    const request = requestFrom(commandArguments);
    void writeCapture(request);
  } catch (error) {
    failCapture(String((error as Error)?.message ?? error));
  }
}

async function writeCapture(request: CaptureRequest): Promise<void> {
  try {
    const path = await captureRoute(request, defaultCaptureDependencies());
    process.stdout.write(`${path}\n`);
  } catch (error) {
    failCapture(String((error as Error)?.message ?? error));
  }
}

function requestFrom(commandArguments: CaptureArguments): CaptureRequest {
  return {
    route: parseRoute(commandArguments.route),
    size: parseSize(commandArguments.size ?? DEFAULT_SIZE),
    out: commandArguments.out ?? ".",
    queue: commandArguments.queue === undefined ? null : resolve(commandArguments.queue),
  };
}

function failCapture(message: string): never {
  process.stderr.write(`ticket:capture: ${message}\n`);
  process.exit(1);
}

/**
 * Captures `request`'s route, and returns the file written. Starts the throwaway instance and board, pairs, shoots, and stops both and removes the
 * throwaway directory whether it worked or not. REFUSES, before anything starts, when the working directory is in another checkout or a Chromium build is missing.
 * A capture that wrote a file notes which checkout's board it shows.
 * Both Chromium builds must start, and a refusal names the command that installs what is missing. A capture never installs anything or asks for root. A process that exits without running
 * this `finally` (a signal's exit) still ends the children and removes the directory, because `exit` runs synchronously and a signal ends through it.
 * @param request the route, the size, where the PNG goes and the queue, if any
 * @param dependencies the checkout, the requirements, and the things the capture starts, asks and writes
 */
export async function captureRoute(request: CaptureRequest, dependencies: CaptureDependencies): Promise<string> {
  refuseBeforeStart(request.route, dependencies);
  return captureInThrowaway(request, dependencies);
}

async function captureInThrowaway(request: CaptureRequest, dependencies: CaptureDependencies): Promise<string> {
  const directory = dependencies.tmp();
  const children: Running[] = [];
  const stopExitCleanup = cleanUpOnExit(directory, children, dependencies);
  try {
    return await captureFromThrowaway({ directory, children }, request, dependencies);
  } finally {
    stopExitCleanup();
    await endThrowaway(directory, children, dependencies);
  }
}

function cleanUpOnExit(directory: string, children: Running[], dependencies: CaptureDependencies): RemovesExitCleanup {
  const onExit = () => {
    for (const child of children) child.kill();
    dependencies.remove(directory);
  };
  process.on("exit", onExit);
  return () => {
    process.off("exit", onExit);
  };
}

async function endThrowaway(directory: string, children: Running[], dependencies: CaptureDependencies): Promise<void> {
  await Promise.all(children.map((child) => child.stop()));
  dependencies.remove(directory);
}

/**
 * REFUSES, before anything starts, a capture that would show another checkout's board, or that this machine or checkout cannot make.
 * @param route the route asked for
 * @param dependencies the checkout and the requirements
 */
function refuseBeforeStart(route: string, dependencies: CaptureDependencies): void {
  refuseAnotherCheckout(route, dependencies);
  refuseMissingBuilds(dependencies);
}

/**
 * REFUSES when the working directory is in a checkout other than the one this command runs from: the PNG would show the running checkout's board and not the changes beside the person,
 * as the installed `atomaut` does from a worktree (HEY-349). Outside any checkout nothing is refused.
 * @param route the route asked for, which the command to run instead names
 * @param dependencies the running checkout and the lookup of the one the working directory is in
 */
function refuseAnotherCheckout(route: string, dependencies: CaptureDependencies): void {
  const working = dependencies.workingCheckout();
  if (working === null || realpathSync(working) === realpathSync(dependencies.checkout)) return;
  throw new CaptureRefusal(`this would capture ${dependencies.checkout}, not ${working}, which you are in. From ${working}, run "pnpm ui:build && node src/bin.ts ticket:capture ${route}", `
    + `with the same flags (a new checkout needs "pnpm --dir ui install --frozen-lockfile --ignore-scripts" first)`);
}

function refuseMissingBuilds(dependencies: CaptureDependencies): void {
  const problems = chromiumProblems(dependencies.chromium());
  if (problems.length > 0) throw new CaptureRefusal(problems.join("\n"));
  if (dependencies.build() === null) throw new CaptureRefusal("this checkout has no board UI build to capture (the board answers its missing-build page): `pnpm ui:build` makes it");
}

/**
 * Starts the throwaway board, captures the route from it, and notes whose board it was. @returns the file written.
 * @param throwaway the throwaway directory, and the children started so far, which the caller stops
 * @param request the route and size of the capture, and where the PNG goes
 * @param dependencies the things the capture starts, asks and writes
 */
async function captureFromThrowaway(throwaway: Pick<Throwaway, "directory" | "children">, request: CaptureRequest, dependencies: CaptureDependencies): Promise<string> {
  const written = await pairAndShoot(await startThrowaway({ ...throwaway, request, dependencies }), request, dependencies);
  dependencies.note(`captured the board of ${dependencies.checkout}`);
  return written;
}

/**
 * Pairs a browser with the started board, opens the route at the size, and writes the PNG. @returns the file written.
 * @param started the throwaway host file the board was started from, and the port the board's UI answers on
 * @param request the route and the size to show, and where the PNG goes
 * @param dependencies the things the capture asks and writes
 */
async function pairAndShoot(started: StartedBoard, request: CaptureRequest, dependencies: CaptureDependencies): Promise<string> {
  const { hostPath, uiPort } = started;
  const settings = readTicketSettings({ [HOST_FILE_ENV]: hostPath }, undefined, dirname(hostPath));
  const cookie = await pairedCookie(settings, dependencies);
  const path = resolve(captureFile(request.out, captureName(request.route, request.size), isExistingDirectory));
  mkdirSync(resolve(path, ".."), { recursive: true });
  await dependencies.shoot({ url: routeAddress(uiPort, request.route), origin: `http://127.0.0.1:${uiPort}`, cookie, size: request.size, ready: READY_SELECTOR, path });
  return path;
}

/**
 * The file a capture is written to: `out` itself when it names a file, else a file named `name` inside it. A folder is one that exists or whose name ends
 * in `/`, so a folder that is yet to be made is named with its slash. PURE over `isDirectory`.
 */
export function captureFile(out: string, name: string, isDirectory: DirectoryTest): string {
  return out.endsWith("/") || isDirectory(out) ? join(out, name) : out;
}

/**
 * The `ticket_session` cookie a paired browser carries, got by trading a fresh pairing code at `POST /pair`. REFUSES when the board does not pair.
 * @param settings the throwaway board's settings, with the port it pairs on
 * @param dependencies the request function and the other things the capture uses
 */
async function pairedCookie(settings: TicketSettings, dependencies: CaptureDependencies): Promise<SessionCookie> {
  const { code } = await pairingCode(settings, dependencies.request);
  const response = await dependencies.request(`http://127.0.0.1:${settings.uiPort}/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  const match = response.headers.getSetCookie().map((line) => /^(ticket_session)=([^;]+)/.exec(line)).find((found) => found !== null);
  if (match === undefined || match === null || !response.ok) throw new CaptureRefusal(`the throwaway board did not pair (${response.status})`);
  return { name: match[1], value: match[2] };
}

/**
 * Starts the throwaway instance and board on two free ports, and waits until both answer. Each child is pushed to `children` as it starts, so a caller
 * that fails part-way still stops the ones that started. @returns the host file's path and the board's port.
 * The config directory is the throwaway one, so no `connections.json` is read.
 * @param throwaway the directory the instance and board keep their files in, the children started so far (which the caller stops), the route and size, and the things the capture starts, asks and writes
 */
async function startThrowaway(throwaway: Throwaway): Promise<StartedBoard> {
  const [port, uiPort] = await twoPorts(throwaway.dependencies);
  const hostPath = prepareThrowaway(throwaway, port, uiPort);
  const environment = throwawayEnvironment(throwaway, hostPath);
  const serve = startTicketCommand(throwaway.dependencies, environment, ["ticket:serve"]);
  throwaway.children.push(serve);
  const ui = startTicketCommand(throwaway.dependencies, environment, ["ticket:ui", "--no-open"]);
  throwaway.children.push(ui);
  await waitForPort({ port, child: serve, name: "ticket:serve", dependencies: throwaway.dependencies });
  await waitForPort({ port: uiPort, child: ui, name: "ticket:ui", dependencies: throwaway.dependencies });
  return { hostPath, uiPort };
}

function prepareThrowaway({ directory, request, dependencies }: Throwaway, port: number, uiPort: number): string {
  const stateDirectory = join(directory, "state");
  const binDirectory = join(directory, "bin");
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  mkdirSync(binDirectory, { recursive: true });
  const hostPath = writeThrowaway(directory, { checkout: dependencies.checkout, stateDir: stateDirectory, binDir: binDirectory, port, uiPort, keyPath: join(directory, "linear-key") });
  if (request.queue !== null) dependencies.copyQueue(request.queue, join(stateDirectory, "tickets", "queue.json"));
  return hostPath;
}

function throwawayEnvironment({ directory, dependencies }: Throwaway, hostPath: string): Record<string, string> {
  return {
    ...Object.fromEntries(Object.entries(dependencies.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    [HOST_FILE_ENV]: hostPath,
    XDG_CONFIG_HOME: join(directory, "xdg"),
    PATH: `${join(directory, "stub")}${delimiter}${dependencies.env.PATH ?? ""}`,
  };
}

function startTicketCommand(dependencies: CaptureDependencies, environment: Record<string, string>, commandArguments: string[]): Running {
  return dependencies.spawn(process.execPath, [join(dependencies.checkout, "src", "bin.ts"), ...commandArguments], environment);
}

/**
 * Two different free ports: the second is asked for again only when it comes back the same as the first.
 * @param dependencies the function that asks for a free port
 */
async function twoPorts(dependencies: CaptureDependencies): Promise<[number, number]> {
  const first = await dependencies.freePort();
  let second = await dependencies.freePort();
  while (second === first) second = await dependencies.freePort();
  return [first, second];
}

/**
 * Writes the throwaway host file, the placeholder key and the herdr stub into `directory`, and returns the host file's path.
 * A real herdr would start a server that outlives the command, so the stub answers the workspace question with none.
 * @param directory the throwaway directory to write into
 * @param facts the checkout, the state and bin directories, the two ports and the key's path the host file names
 */
function writeThrowaway(directory: string, facts: ThrowawayFacts): string {
  const hostPath = join(directory, "host.json");
  writeFileSync(hostPath, `${JSON.stringify(captureHost(facts), null, 2)}\n`, { mode: 0o600 });
  writeFileSync(facts.keyPath, PLACEHOLDER_KEY, { mode: 0o600 });
  mkdirSync(join(directory, "stub"), { recursive: true });
  const herdr = join(directory, "stub", "herdr");
  writeFileSync(herdr, HERDR_STUB);
  chmodSync(herdr, 0o755);
  return hostPath;
}

/**
 * Waits until `port` answers, or the child has exited, or `START_MS` has passed; the last two are refusals that name what the child said.
 * @param wait the port the child must answer on, the child being waited for, its command name for a refusal to name, and the clock, the port check and the pause between checks
 */
async function waitForPort(wait: PortWait): Promise<void> {
  const { port, child, name, dependencies } = wait;
  const until = dependencies.now() + START_MS;
  while (dependencies.now() < until) {
    if (await hasAnsweredYet(wait)) return;
    await dependencies.sleep(POLL_MS);
  }
  throw new CaptureRefusal(`${name} did not answer on 127.0.0.1:${port} within ${START_MS / 1000} seconds: ${lastLines(child)}`);
}

async function hasAnsweredYet({ port, child, name, dependencies }: PortWait): Promise<boolean> {
  if (await dependencies.listening(port)) return true;
  if (child.exited()) throw new CaptureRefusal(`${name} stopped before it answered on 127.0.0.1:${port}: ${lastLines(child)}`);
  return false;
}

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
  if (!existsSync(from)) throw new CaptureRefusal(`there is no queue file ${from}`);
  saveQueue(to, readQueueAt(from, 1));
}

/** Opens `shot` in a headless browser: the paired cookie, the size as the viewport, the section drawn, and the screenshot at that size. */
export async function shootWithPlaywright(shot: Shot): Promise<void> {
  const browser = await chromium.launch({ headless: true });
  // eslint-disable-next-line unicorn/prefer-dispose -- a Browser is not disposable, so the close in this finally is what ends it, whether the shot worked or not
  try {
    await shootInBrowser(browser, shot);
  } finally {
    await browser.close();
  }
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

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  runFromCommandLine();
}
