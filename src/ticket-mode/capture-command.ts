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
import { chromium, type Browser } from "playwright-core";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { stopChild } from "../lib/stop-child.ts";
import { chromiumProblems, chromiumReport, type ChromiumReport } from "../install/programs/chromium.ts";
import { TOOL_ROOT } from "../install/paths.ts";
import { saveQueue } from "./queue-store/queue.ts";
import { readQueueAt } from "./queue-store/read.ts";
import { pairingCode } from "./pair-command.ts";
import { buildCandidates, findBuild } from "./ui-server/ui-build.ts";
import { HOST_FILE_ENV, readTicketSettings, type TicketSettings } from "./settings/settings.ts";
import { CaptureRefusal, DEFAULT_SIZE, HERDR_STUB, type Size, captureHost, captureName, parseRoute, parseSize, READY_SELECTOR, routeAddress } from "./ui-server/capture.ts";

/** How long each child may take to answer on its port before the capture is refused, with what it printed. */
const START_MS = 30_000;
const POLL_MS = 100;
/** How long a child may take to stop after its SIGTERM before it is killed. */
const STOP_MS = 5_000;

/** The Linear key the throwaway tracker reads: a placeholder, never a real key. */
const PLACEHOLDER_KEY = "capture-placeholder\n";

/** One child process the capture started, and what it said. `kill` sends SIGTERM; `stop` does that too, and resolves once the child has exited. */
export type Running = Readonly<{ stderr: () => string; exited: () => boolean; kill: () => void; stop: () => Promise<void> }>;

/** What a browser is asked to show: the page's address, the paired session, the size, the section that marks it drawn, and the file to write. */
export type Shot = Readonly<{ url: string; origin: string; cookie: Readonly<{ name: string; value: string }>; size: Size; ready: string; path: string }>;

/** What a capture runs with: the checkout, the requirements, and the things it starts, asks and writes. Tests inject each. */
export type CaptureDeps = Readonly<{
  checkout: string;
  /** The root of the atomaut checkout the working directory is in ({@link checkoutAround}), or null when it is in none. */
  workingCheckout: () => string | null;
  /** Says one line to the person, beside the PNG's path, which alone goes to stdout. */
  note: (line: string) => void;
  env: Readonly<Record<string, string | undefined>>;
  chromium: () => ChromiumReport;
  /** Where the board's build is (`ui-build.ts`), or null when there is none: the board is its missing-build page then, which has no page to capture. */
  build: () => string | null;
  /** A new, empty throwaway directory, which the capture removes when it ends. */
  tmp: () => string;
  /** A port nothing is listening on, on 127.0.0.1, free when it is asked. */
  freePort: () => Promise<number>;
  /** Starts `file` with `args` and `env`, its stdout dropped, and returns it. */
  spawn: (file: string, commandArguments: string[], environment: Record<string, string>) => Running;
  /** Whether something answers on 127.0.0.1:`port`. */
  listening: (port: number) => Promise<boolean>;
  request: typeof fetch;
  /** Opens a headless browser at `shot.url`, with `shot.cookie`, at `shot.size`, waits for `shot.ready`, and writes `shot.path`. */
  shoot: (shot: Shot) => Promise<void>;
  /** Copies the queue whose `queue.json` is `from` into the throwaway state directory, whole in one file, which the board started there moves into a database of its own. */
  copyQueue: (from: string, to: string) => void;
  remove: (dir: string) => void;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}>;

/** One capture as asked for: the route, the size, where the PNG goes, and the queue a worker can show, if any. */
export type CaptureRequest = Readonly<{ route: string; size: Size; out: string; queue: string | null }>;

type Throwaway = Readonly<{ dir: string; children: Running[]; request: CaptureRequest; deps: CaptureDeps }>;

type PortWait = Readonly<{ port: number; child: Running; name: string; deps: CaptureDeps }>;

/** Whether `path` is an existing folder. */
const existsDirectory = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();

/**
 * The last lines a child printed, for a refusal to name, or what it printed nothing.
 * @param child the child whose stderr is read
 */
const lastLines = (child: Running): string => child.stderr().trim().split("\n").slice(-3).join(" | ") || "it printed nothing";

type CaptureArguments = Readonly<{ route: string; size: string | undefined; out: string | undefined; queue: string | undefined }>;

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
    captureRoute(request, defaultCaptureDeps()).then((path) => {
      process.stdout.write(`${path}\n`);
    }, (error) => failCapture(String((error as Error)?.message ?? error)));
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
 * @param deps the checkout, the requirements, and the things the capture starts, asks and writes
 */
export async function captureRoute(request: CaptureRequest, deps: CaptureDeps): Promise<string> {
  refuseBeforeStart(request.route, deps);
  return captureInThrowaway(request, deps);
}

async function captureInThrowaway(request: CaptureRequest, dependencies: CaptureDeps): Promise<string> {
  const dir = dependencies.tmp();
  const children: Running[] = [];
  const stopExitCleanup = cleanUpOnExit(dir, children, dependencies);
  try {
    return await captureFromThrowaway({ dir, children }, request, dependencies);
  } finally {
    stopExitCleanup();
    await endThrowaway(dir, children, dependencies);
  }
}

function cleanUpOnExit(dir: string, children: Running[], dependencies: CaptureDeps): () => void {
  const onExit = () => {
    for (const child of children) child.kill();
    dependencies.remove(dir);
  };
  process.on("exit", onExit);
  return () => {
    process.off("exit", onExit);
  };
}

async function endThrowaway(dir: string, children: Running[], dependencies: CaptureDeps): Promise<void> {
  await Promise.all(children.map((child) => child.stop()));
  dependencies.remove(dir);
}

/**
 * REFUSES, before anything starts, a capture that would show another checkout's board, or that this machine or checkout cannot make.
 * @param route the route asked for
 * @param deps the checkout and the requirements
 */
function refuseBeforeStart(route: string, deps: CaptureDeps): void {
  refuseAnotherCheckout(route, deps);
  refuseMissingBuilds(deps);
}

/**
 * REFUSES when the working directory is in a checkout other than the one this command runs from: the PNG would show the running checkout's board and not the changes beside the person,
 * as the installed `atomaut` does from a worktree (HEY-349). Outside any checkout nothing is refused.
 * @param route the route asked for, which the command to run instead names
 * @param deps the running checkout and the lookup of the one the working directory is in
 */
function refuseAnotherCheckout(route: string, deps: CaptureDeps): void {
  const working = deps.workingCheckout();
  if (working === null || realpathSync(working) === realpathSync(deps.checkout)) return;
  throw new CaptureRefusal(`this would capture ${deps.checkout}, not ${working}, which you are in. From ${working}, run "pnpm ui:build && node src/bin.ts ticket:capture ${route}", `
    + `with the same flags (a new checkout needs "pnpm --dir ui install --frozen-lockfile --ignore-scripts" first)`);
}

function refuseMissingBuilds(dependencies: CaptureDeps): void {
  const problems = chromiumProblems(dependencies.chromium());
  if (problems.length > 0) throw new CaptureRefusal(problems.join("\n"));
  if (dependencies.build() === null) throw new CaptureRefusal("this checkout has no board UI build to capture (the board answers its missing-build page): `pnpm ui:build` makes it");
}

/**
 * Starts the throwaway board, captures the route from it, and notes whose board it was. @returns the file written.
 * @param throwaway the throwaway directory, and the children started so far, which the caller stops
 * @param request the route and size of the capture, and where the PNG goes
 * @param deps the things the capture starts, asks and writes
 */
async function captureFromThrowaway(throwaway: Readonly<{ dir: string; children: Running[] }>, request: CaptureRequest, deps: CaptureDeps): Promise<string> {
  const written = await pairAndShoot(await startThrowaway({ ...throwaway, request, deps }), request, deps);
  deps.note(`captured the board of ${deps.checkout}`);
  return written;
}

/**
 * Pairs a browser with the started board, opens the route at the size, and writes the PNG. @returns the file written.
 * @param started the throwaway host file the board was started from, and the port the board's UI answers on
 * @param request the route and the size to show, and where the PNG goes
 * @param deps the things the capture asks and writes
 */
async function pairAndShoot(started: Readonly<{ hostPath: string; uiPort: number }>, request: CaptureRequest, deps: CaptureDeps): Promise<string> {
  const { hostPath, uiPort } = started;
  const settings = readTicketSettings({ [HOST_FILE_ENV]: hostPath }, undefined, dirname(hostPath));
  const cookie = await pairedCookie(settings, deps);
  const path = resolve(captureFile(request.out, captureName(request.route, request.size), existsDirectory));
  mkdirSync(resolve(path, ".."), { recursive: true });
  await deps.shoot({ url: routeAddress(uiPort, request.route), origin: `http://127.0.0.1:${uiPort}`, cookie, size: request.size, ready: READY_SELECTOR, path });
  return path;
}

/**
 * The file a capture is written to: `out` itself when it names a file, else a file named `name` inside it. A folder is one that exists or whose name ends
 * in `/`, so a folder that is yet to be made is named with its slash. PURE over `isDirectory`.
 */
export function captureFile(out: string, name: string, isDirectory: (path: string) => boolean): string {
  return out.endsWith("/") || isDirectory(out) ? join(out, name) : out;
}

/**
 * The `ticket_session` cookie a paired browser carries, got by trading a fresh pairing code at `POST /pair`. REFUSES when the board does not pair.
 * @param settings the throwaway board's settings, with the port it pairs on
 * @param deps the request function and the other things the capture uses
 */
async function pairedCookie(settings: TicketSettings, deps: CaptureDeps): Promise<Readonly<{ name: string; value: string }>> {
  const { code } = await pairingCode(settings, deps.request);
  const response = await deps.request(`http://127.0.0.1:${settings.uiPort}/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  const match = response.headers.getSetCookie().map((line) => /^(ticket_session)=([^;]+)/.exec(line)).find((found) => found !== null);
  if (!response.ok || match === undefined || match === null) throw new CaptureRefusal(`the throwaway board did not pair (${response.status})`);
  return { name: match[1], value: match[2] };
}

/**
 * Starts the throwaway instance and board on two free ports, and waits until both answer. Each child is pushed to `children` as it starts, so a caller
 * that fails part-way still stops the ones that started. @returns the host file's path and the board's port.
 * The config directory is the throwaway one, so no `connections.json` is read.
 * @param throwaway the directory the instance and board keep their files in, the children started so far (which the caller stops), the route and size, and the things the capture starts, asks and writes
 */
async function startThrowaway(throwaway: Throwaway): Promise<Readonly<{ hostPath: string; uiPort: number }>> {
  const [port, uiPort] = await twoPorts(throwaway.deps);
  const hostPath = prepareThrowaway(throwaway, port, uiPort);
  const environment = throwawayEnvironment(throwaway, hostPath);
  const serve = startTicketCommand(throwaway.deps, environment, ["ticket:serve"]);
  throwaway.children.push(serve);
  const ui = startTicketCommand(throwaway.deps, environment, ["ticket:ui", "--no-open"]);
  throwaway.children.push(ui);
  await waitForPort({ port, child: serve, name: "ticket:serve", deps: throwaway.deps });
  await waitForPort({ port: uiPort, child: ui, name: "ticket:ui", deps: throwaway.deps });
  return { hostPath, uiPort };
}

function prepareThrowaway({ dir, request, deps }: Throwaway, port: number, uiPort: number): string {
  const stateDir = join(dir, "state");
  const binDir = join(dir, "bin");
  mkdirSync(join(stateDir, "tickets"), { recursive: true });
  mkdirSync(binDir, { recursive: true });
  const hostPath = writeThrowaway(dir, { checkout: deps.checkout, stateDir, binDir, port, uiPort, keyPath: join(dir, "linear-key") });
  if (request.queue !== null) deps.copyQueue(request.queue, join(stateDir, "tickets", "queue.json"));
  return hostPath;
}

function throwawayEnvironment({ dir, deps }: Throwaway, hostPath: string): Record<string, string> {
  return {
    ...Object.fromEntries(Object.entries(deps.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    [HOST_FILE_ENV]: hostPath,
    XDG_CONFIG_HOME: join(dir, "xdg"),
    PATH: `${join(dir, "stub")}${delimiter}${deps.env.PATH ?? ""}`,
  };
}

function startTicketCommand(dependencies: CaptureDeps, environment: Record<string, string>, commandArguments: string[]): Running {
  return dependencies.spawn(process.execPath, [join(dependencies.checkout, "src", "bin.ts"), ...commandArguments], environment);
}

/**
 * Two different free ports: the second is asked for again only when it comes back the same as the first.
 * @param deps the function that asks for a free port
 */
async function twoPorts(deps: CaptureDeps): Promise<[number, number]> {
  const first = await deps.freePort();
  let second = await deps.freePort();
  while (second === first) second = await deps.freePort();
  return [first, second];
}

/**
 * Writes the throwaway host file, the placeholder key and the herdr stub into `dir`, and returns the host file's path.
 * A real herdr would start a server that outlives the command, so the stub answers the workspace question with none.
 * @param dir the throwaway directory to write into
 * @param facts the checkout, the state and bin directories, the two ports and the key's path the host file names
 */
function writeThrowaway(dir: string, facts: Readonly<{ checkout: string; stateDir: string; binDir: string; port: number; uiPort: number; keyPath: string }>): string {
  const hostPath = join(dir, "host.json");
  writeFileSync(hostPath, `${JSON.stringify(captureHost(facts), null, 2)}\n`, { mode: 0o600 });
  writeFileSync(facts.keyPath, PLACEHOLDER_KEY, { mode: 0o600 });
  mkdirSync(join(dir, "stub"), { recursive: true });
  const herdr = join(dir, "stub", "herdr");
  writeFileSync(herdr, HERDR_STUB);
  chmodSync(herdr, 0o755);
  return hostPath;
}

/**
 * Waits until `port` answers, or the child has exited, or `START_MS` has passed; the last two are refusals that name what the child said.
 * @param wait the port the child must answer on, the child being waited for, its command name for a refusal to name, and the clock, the port check and the pause between checks
 */
async function waitForPort(wait: PortWait): Promise<void> {
  const { port, child, name, deps } = wait;
  const until = deps.now() + START_MS;
  while (deps.now() < until) {
    if (await answersYet(wait)) return;
    await deps.sleep(POLL_MS);
  }
  throw new CaptureRefusal(`${name} did not answer on 127.0.0.1:${port} within ${START_MS / 1000} seconds: ${lastLines(child)}`);
}

async function answersYet({ port, child, name, deps }: PortWait): Promise<boolean> {
  if (await deps.listening(port)) return true;
  if (child.exited()) throw new CaptureRefusal(`${name} stopped before it answered on 127.0.0.1:${port}: ${lastLines(child)}`);
  return false;
}

/** The real dependencies: this checkout, the environment, the machine's Chromium, a throwaway directory, free ports and the real children. */
export function defaultCaptureDeps(): CaptureDeps {
  return { ...checkoutDependencies(), ...machineDependencies(), ...processDependencies() };
}

function checkoutDependencies(): Pick<CaptureDeps, "checkout" | "workingCheckout" | "note"> {
  return {
    checkout: TOOL_ROOT,
    workingCheckout: () => checkoutAround(process.cwd()),
    note: (line) => process.stderr.write(`ticket:capture: ${line}\n`),
  };
}

function machineDependencies(): Pick<CaptureDeps, "env" | "chromium" | "build" | "tmp" | "copyQueue" | "remove"> {
  return {
    env: process.env,
    chromium: () => chromiumReport(),
    build: () => findBuild(buildCandidates()),
    tmp: () => mkdtempSync(join(tmpdir(), "agent-org-capture-")),
    copyQueue,
    remove: (dir) => rmSync(dir, { recursive: true, force: true }),
  };
}

function processDependencies(): Pick<CaptureDeps, "freePort" | "spawn" | "listening" | "request" | "shoot" | "now" | "sleep"> {
  return {
    freePort: realFreePort,
    spawn: realSpawn,
    listening: realListening,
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
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (isCheckout(dir)) return dir;
    if (dir === dirname(dir)) return null;
  }
}

/**
 * Whether `dir` is the root of an atomaut checkout.
 * @param dir the folder to look at
 */
function isCheckout(dir: string): boolean {
  const manifest = join(dir, "package.json");
  if (!existsSync(join(dir, "src", "ticket-mode", "capture-command.ts")) || !existsSync(manifest)) return false;
  return (JSON.parse(readFileSync(manifest, "utf8")) as { name?: unknown }).name === "atomaut";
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
 * @param args the arguments it is run with
 * @param env the environment it runs with
 */
function realSpawn(file: string, args: string[], env: Record<string, string>): Running {
  const child = spawn(file, args, { env, stdio: ["ignore", "ignore", "pipe"] });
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
function textOf(stream: Readable): () => string {
  let text = "";
  stream.on("data", (chunk: Buffer) => {
    text += chunk.toString("utf8");
  });
  return () => text;
}

/** Whether something accepts a connection on 127.0.0.1:`port`. */
function realListening(port: number): Promise<boolean> {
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
