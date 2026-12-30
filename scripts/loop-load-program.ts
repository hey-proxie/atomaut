import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

import { isGroupStopped, signalGroup } from "../src/lib/processes/stop-child.ts";
import type { RequestHealthView } from "../src/ticket-mode/health-route.types.ts";
import { HOLD_MS } from "../src/ticket-mode/instance-health/health-figures.ts";
import type { LoopReading } from "../src/ticket-mode/instance-health/loop-delay.types.ts";
import type { AnsweredRead, Condition, Health, PortPair, PortPicker, ReadAnswer, ReadTimes, Result, RoundLimits, RoundsRead, RouteTimes, SignalHandler, SpawnedInstance, Starter, StartFailureFacts, StartOptions, StartWait, Stopper, StopperInput, Throwaway, Unfollow } from "./loop-load.types.ts";
import { BOARD_KEY, boardHoldIn, CHECKOUT, GH_SECONDS, HERDR_SECONDS, memoryBaseIn, PASS_SETTLED, PASS_START, removeEmptyMemoryBase, SWEEP_MS, throwaway } from "./loop-load-stand-ins.ts";
export { HOLD_LOG, QUIET_LOG } from "./loop-load-stand-ins.ts";

const ROUNDS = 20;
const ROUND_GAP_MS = 250;
/** No round starts after this long, so a run against an instance that holds every read still ends within its caller's few minutes: it then fails, with the rounds it made. */
export const READS_FOR_MS = 90_000;
/** How many times a throwaway instance is started when its ports are taken: one clash is rare, and three in a row is no clash. */
const START_TRIES = 3;
/** A route whose p99 is this or more fails the run: the ticket's bound on a read. */
export const READ_LIMIT_MS = 200;
const START_WAIT_MS = 60_000;
/** How much of an instance's output a start failure keeps: the last of it. */
const OUTPUT_TAIL_BYTES = 16 * 1024;
/** A read that takes this long is given up on, and counts as this long with no answer. */
const READ_TIMEOUT_MS = 15_000;
/** The pull request this script reads through the board's code host (A11-477): the throwaway host's `gh` refuses it, and the refusal is timed like any answer. */
const PULL_RECORD_READ = "/api/pulls/record?pull=https%3A%2F%2Fgithub.com%2Fa11ign%2Flab%2Fpull%2F7";
/** The board's own log (A11-478): its fill lines of the hour before this script loaded, as `board_log {kind: "fill"}` reads them. Where the throwaway host has no journal, the 502 is timed all the same. */
const BOARD_LOG_READ = `/api/board-log?since=${Date.now() - 3_600_000}&kind=fill`;
/** The host's health (A11-478): its load, cores, services and update status. */
const HOST_READ = "/api/host";
const ERRORS_READ = `/api/monitoring/errors?since=${Date.now() - 3_600_000}`;
/** One host's stored lines (HEY-582), as `ticket:journal` searches them. The throwaway host has no store, and the refusal is timed like any answer. */
const JOURNAL_READ = `/api/monitoring/journal?host=agents&match=error&since=${Date.now() - 3_600_000}`;
/** The stored log lines (HEY-592), as the `monitoring` tool reads them. The throwaway host has no store, and the refusal is timed like any answer. */
const MONITORING_READ = "/api/monitoring/read?kind=lines";
/** What happened to the runs in the hour before this script loaded, as `check_in` reads it. */
const RUN_CHANGES_READ = `/api/run-changes?since=${Date.now() - 3_600_000}`;

/** The pull requests a person handed the board, as `follow_pr` lists them. */
const FOLLOWED_READ = "/api/pulls/followed";
/** The approved pull requests the queue will not take (HEY-396), as `check_in` reads them. The throwaway host's `gh` refuses, and the refusal is timed like any answer. */
const UNQUEUED_READ = "/api/pulls/unqueued";
/** The host's budget (HEY-143), as the `budget` tool reads it. */
const BUDGET_READ = "/api/budget";
/** The end of a run's terminal (A11-479), as `pane {key}` reads it. Where the throwaway board has no run of the key, the 404 is timed all the same. */
const PANE_READ = "/api/pane?key=NBF-1&lines=40";
/** The address of the board's page (A11-480), as `pair_code` reads it before it asks the page for a code. */
const PAGE_ADDRESS_READ = "/api/page-address";
/** A host setting by dotted path (A11-504), as `config {path}` reads it: the Settings page's rows under the path, masked. */
const SETTINGS_KEYS_READ = "/api/settings/keys?path=tickets";
/** The host's doctor (A11-504), as `doctor` reads it. The reads of one run share one doctor child (`sharedDoctor`); one that takes past the read's limit counts as that long with no answer. */
const DOCTOR_READ = "/api/doctor";
/** One file of a repository through the board's code host (A11-505), as `repo_file {repo: "lab", path: "README.md"}` reads it. The throwaway host's `gh` refuses it, and the refusal is timed like any answer. */
const REPO_FILE_READ = "/api/repo-file?repo=lab&path=README.md";
/**
 * Every read route of the instance, and its health: each `GET /api/*` route of `server.ts` and its route modules, and the Assignee scope's page of `/api/tickets`.
 * `loop-load-routes.test.ts` holds this list to the routes the source answers. On this throwaway host `/api/people`, `/api/projects`, `/api/search`, `/api/tickets` and its scope and project pages answer an
 * error, since its tracker is offline (and `/api/pulls/record`, A11-477, since its `gh` is), and are timed all the same: a refusal waits behind a held loop as long as any answer.
 */
export const ROUTES = ["/api/config", "/api/settings", "/api/plugins", "/api/pick", "/api/people", "/api/projects", "/api/search?q=queue", "/api/tickets", "/api/tickets?assignee=me", "/api/tickets?project=web", "/api/parents", "/api/queue", "/api/writer",
  "/api/session-asks", "/api/board-signals", "/api/filings", "/api/unrouted-waits", "/api/health", "/api/interventions", "/api/flakes", "/api/ci-weeks", "/api/outcomes", "/api/suggestion?keys=NBF-1",
  PULL_RECORD_READ, BOARD_LOG_READ, HOST_READ, BUDGET_READ, PANE_READ, PAGE_ADDRESS_READ, SETTINGS_KEYS_READ, DOCTOR_READ, REPO_FILE_READ, ERRORS_READ, JOURNAL_READ, MONITORING_READ, RUN_CHANGES_READ, FOLLOWED_READ, UNQUEUED_READ];
/**
 * The GET routes the board thread answers (A11-282): `/api/session-asks` marks each check it lists as sent, a change to the checks file, whose one writer is the board thread, and `/api/board-signals` (A11-533) and `/api/filings` (HEY-160) are answered beside it; and
 * `/api/pulls/record` (A11-477) reads one pull request through the board's code host, whose plugins are the board thread's (`mcp-routes.ts`), and `/api/board-log` and `/api/host` (A11-478) and `/api/pane` (A11-479) and `/api/page-address` (A11-480) and `/api/settings/keys` and `/api/doctor` (A11-504) and `/api/repo-file` (A11-505) and `/api/budget` (HEY-143) and `/api/monitoring/errors` (HEY-289) and `/api/monitoring/journal` (HEY-582) and `/api/monitoring/read` (HEY-592) and `/api/run-changes` and `/api/pulls/unqueued` (`check_in`) are answered there too. They are
 * timed and shown, and held to no bound: they wait while the board thread is held, as every write does. A session reads them, never a board page.
 */
export const BOARD_THREAD_ROUTES: readonly string[] = ["/api/session-asks", "/api/board-signals", "/api/filings", PULL_RECORD_READ, BOARD_LOG_READ, HOST_READ, BUDGET_READ, PANE_READ, PAGE_ADDRESS_READ, SETTINGS_KEYS_READ, DOCTOR_READ, REPO_FILE_READ, ERRORS_READ, JOURNAL_READ, MONITORING_READ, RUN_CHANGES_READ, FOLLOWED_READ, UNQUEUED_READ];

const sleep = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

const round = (ms: number): number => Math.round(ms);

/**
 * Starts this checkout's `ticket:serve` from a throwaway host in `directory`, and resolves once it answers. Throws when it exits first (by code or by signal) or does not answer within 60 s, saying which, with the last of its stdout and stderr. `gated` makes every `gh` call
 * wait until `releaseGh()`, so the sweeps' calls stay held for as long as the caller likes and no clock is involved; stopping the instance opens the gate too. `holdsBoardThread` loads the preload
 * that can hold the board thread with a synchronous call on demand (`holdBoardThread()`, `loop-load-hold.ts`): the board thread makes no such call of its own any more, so a test of what the request thread does while it is held makes it.
 */
/** How long a stopped throwaway instance has to exit on SIGTERM before it is killed. */
const STOP_GRACE_MS = 10_000;
/** The signals that end a caller by default, and that reached the instance too while it shared the caller's group and terminal. */
const CALLER_ENDING_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * How many synchronous spawns the request thread made after it listened: 0 for an instance with one thread, which counts none. PURE.
 * @param health the instance's health answer, or null when it gave none
 */
const syncCallsOf = (health: Health | null): number => (health !== null && "requestThreadSyncCalls" in health ? health.requestThreadSyncCalls : 0);

export async function measureAndPrint(directory: string): Promise<void> {
  const result = await measure(directory);
  process.stdout.write(process.argv.includes("--json") ? `${JSON.stringify(result, null, 2)}\n` : report(result));
  process.exitCode = result.pass ? 0 : 1;
}

/**
 * Starts the throwaway instance, waits for a sweep's first `gh` call, and reads every route while the sweeps run.
 * @param directory the throwaway folder
 */
async function measure(directory: string): Promise<Result> {
  const { port, ghLog, stop } = await startThrowawayInstance(directory);
  try {
    return await readUnderSweeps(port, ghLog);
  } finally {
    await stop();
  }
}

async function readUnderSweeps(port: number, ghLog: string): Promise<Result> {
  await waitFor("a sweep's first gh call", () => existsSync(ghLog));
  const { routes, health, rounds } = await readRounds(port);
  const ghCalls = readFileSync(ghLog, "utf8").split("\n").filter(Boolean).length;
  return { routes, health, rounds, ghCalls, pass: isPassing(routes, health, rounds) };
}

/**
 * Whether a run passes: every round made, every route the request thread answers under READ_LIMIT_MS at p99, no synchronous spawn on the request thread, and no hold of the board thread's loop: the figure the board watches
 * (`syncHolds.lastHour`, under 10 an hour) is 0 here, since the stand-ins are slower than `HOLD_MS` and any synchronous call the passes make would be counted. PURE.
 * @param routes each read route's times and statuses
 * @param health the instance's last health answer, or null
 * @param rounds how many rounds were made
 */
export function isPassing(routes: readonly RouteTimes[], health: Health | null, rounds: number): boolean {
  const bounded = routes.filter((route) => !BOARD_THREAD_ROUTES.includes(route.route));
  return rounds === ROUNDS && bounded.every((route) => route.p99Ms < READ_LIMIT_MS) && syncCallsOf(health) === 0 && syncHoldsOf(health) === 0;
}

/**
 * How many synchronous calls held the board thread's loop for `HOLD_MS` or more, as `/api/health` counts them (`syncHolds.lastHour`), or null when the health carries no such figure yet. PURE.
 * @param health the instance's last health answer, or null
 */
export function syncHoldsOf(health: Health | null): number | null {
  if (health === null) return null;
  return "figures" in health ? (health.figures?.syncHolds.lastHour ?? null) : health.measured.holds;
}

/**
 * Every read route's times and statuses over up to `rounds` rounds, each round all at once, the last health the instance answered, and how many rounds were made. No round
 * starts after `forMs`.
 * @param port the instance's port
 * @param options the round limits
 * @param options.rounds the most rounds to make
 * @param options.forMs no round starts after this many ms
 */
export async function readRounds(port: number, { rounds = ROUNDS, forMs = READS_FOR_MS }: Partial<RoundLimits> = {}): Promise<RoundsRead> {
  const times: ReadTimes = new Map(ROUTES.map((route) => [route, { ms: [], statuses: [] }]));
  let health: Health | null = null;
  const until = Date.now() + forMs;
  let done = 0;
  for (; done < rounds && Date.now() < until; done += 1) {
    health = await readRound(port, times, health);
    await sleep(ROUND_GAP_MS);
  }
  const routes = routeTimesOf(times);
  return { routes, health, rounds: done };
}

function routeTimesOf(times: ReadTimes): RouteTimes[] {
  return ROUTES.map((route) => {
    const { ms, statuses } = times.get(route) ?? { ms: [], statuses: [] };
    return { route, p50Ms: round(percentile(ms, 50)), p99Ms: round(percentile(ms, 99)), maxMs: round(Math.max(...ms)), statuses: [...new Set(statuses)] };
  });
}

type TimedRead = Awaited<ReturnType<typeof timedRead>>;

/** Reads every route at once into `times`, and answers the health `port` gave, or `lastHealth` when this round got none. */
async function readRound(port: number, times: ReadTimes, lastHealth: Health | null): Promise<Health | null> {
  const reads = await Promise.all(ROUTES.map(async (route) => [route, await timedRead(port, route)] as const));
  let health = lastHealth;
  for (const [route, read] of reads) {
    recordRead(times, route, read);
    if (route === "/api/health" && read.status === 200) health = JSON.parse(read.body) as Health;
  }
  return health;
}

function recordRead(times: ReadTimes, route: string, read: TimedRead): void {
  times.get(route)?.ms.push(read.ms);
  times.get(route)?.statuses.push(read.status);
}

/**
 * The nearest-rank percentile of `values`. PURE.
 * @param values the numbers to rank
 * @param percent the percentile, from 0 to 100
 */
export function percentile(values: readonly number[], percent: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.ceil((percent / 100) * sorted.length) - 1)];
}

/**
 * One timed read: how long it took in ms, and its status (0 when no answer came).
 * @param port the instance's port
 * @param path the route to read, after the host and port
 */
export async function timedRead(port: number, path: string): Promise<ReadAnswer> {
  const started = performance.now();
  try {
    return await answeredRead(`http://127.0.0.1:${port}${path}`, started);
  } catch (error) {
    return { ms: performance.now() - started, status: 0, body: "", error: describeReadError(error) };
  }
}

/** What a failed read was, for `error`: the error's name, and its `code` where fetch nests it in `cause` (`ECONNREFUSED`, or `TimeoutError` for the read's limit). PURE. */
export function describeReadError(error: unknown): string {
  const name = Error.isError(error) ? error.name : "Error";
  const cause: unknown = Error.isError(error) ? error.cause : undefined;
  const code = typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "";
  return code === "" ? name : `${name} ${code}`;
}

async function answeredRead(url: string, started: number): Promise<AnsweredRead> {
  const response = await fetch(url, { headers: { "x-ticket-token": BOARD_KEY }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  const body = await response.text();
  return { ms: performance.now() - started, status: response.status, body };
}

export async function waitFor(what: string, isMet: Condition): Promise<void> {
  const until = Date.now() + START_WAIT_MS;
  while (Date.now() < until) {
    if (await isMet()) return;
    await sleep(100);
  }
  throw new Error(`${what} did not happen within ${START_WAIT_MS / 1000} s`);
}

/**
 * Starts the instance, on other ports when one it was given was taken between `freePort` letting it go and the instance listening on it. It leads a
 * group of its own, so `stop` waits for everything it starts, not for `bin.ts` alone.
 * @param directory the throwaway folder
 * @param options the start's options
 * @param options.gated whether every `gh` call waits until `releaseGh()`
 * @param options.holdsBoardThread whether the instance loads the preload that holds the board thread
 * @param options.quiet whether the instance makes no background checks and sees a calm host
 * @param options.passes `asked` for an instance that makes a pass only when `startPass()` asks
 */
export function startThrowawayInstance(directory: string, options: StartOptions = {}): Promise<Throwaway> {
  return onOtherPortsWhenTaken(async () => startOnPorts(directory, await freePorts(), options));
}

/**
 * What `start` gives, asked again while it fails because a port was taken, `START_TRIES` times in all. Any other failure is thrown at once.
 * @param start starts an instance on ports it picks itself
 * @param tries how many starts are left, this one with them
 */
export async function onOtherPortsWhenTaken<Started>(start: Starter<Started>, tries: number = START_TRIES): Promise<Started> {
  try {
    return await start();
  } catch (error) {
    if (tries <= 1 || !String(error).includes("EADDRINUSE")) throw error;
    return onOtherPortsWhenTaken(start, tries - 1);
  }
}

async function startOnPorts(directory: string, { port, uiPort }: PortPair, { gated = false, holdsBoardThread = false, quiet = false, passes }: StartOptions): Promise<Throwaway> {
  const gate = join(directory, "gh.gate");
  const ghDoneLog = join(directory, "gh.done.log");
  forgetLastStart([gate, ghDoneLog, join(directory, PASS_START), join(directory, PASS_SETTLED)]);
  const { env, ghLog, herdrLog } = await throwaway({ dir: directory, port, uiPort, hold: gated ? { kind: "gate", gate, doneLog: ghDoneLog } : { kind: "sleep" }, boardHold: holdsBoardThread ? boardHoldIn(directory) : null, quiet, passes });
  const releaseGh = () => { if (gated || holdsBoardThread) writeFileSync(gate, ""); };
  const controls = controlsOf(directory);
  const { instance, output, unfollow } = spawnInstance(env);
  const stop = stopperOf({ instance, env, releaseGh, unfollow });
  await awaitAnswerOrExit({ port, uiPort, instance, output, stop });
  return { port, key: BOARD_KEY, dir: directory, env, ghLog, herdrLog, ghDoneLog, releaseGh, ...controls, output: () => output.text(), stop };
}

/**
 * What a test asks of the board in `directory` while it runs, each through a file there that a preload reads or writes.
 * @param directory the throwaway folder
 */
export function controlsOf(directory: string): Pick<Throwaway, "holdBoardThread" | "startPass" | "hasSettled"> {
  const settled = join(directory, PASS_SETTLED);
  return {
    holdBoardThread: () => { writeFileSync(join(directory, "board-thread.start"), ""); },
    startPass: () => { writeFileSync(join(directory, PASS_START), ""); },
    hasSettled: (when) => existsSync(settled) && readFileSync(settled, "utf8") === when,
  };
}

/**
 * A start that failed was stopped, which opened its gate: the next one in the folder has to find it shut, and none of the calls that ended then.
 * @param files the gate, and the log of the calls that ended
 */
function forgetLastStart(files: readonly string[]): void {
  for (const file of files) rmSync(file, { force: true });
}

async function freePorts(): Promise<PortPair> {
  const port = await freePort();
  const uiPort = await portApartFrom(port);
  return { port, uiPort };
}

function spawnInstance(environment: NodeJS.ProcessEnv): SpawnedInstance {
  const instance: ChildProcess = spawn(process.execPath, [join(CHECKOUT, "src", "bin.ts"), "ticket:serve"], { env: environment, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const unfollow = followCaller(instance);
  const output = new OutputTail();
  instance.stdout?.on("data", (chunk: Buffer) => { output.append("stdout", chunk.toString()); });
  instance.stderr?.on("data", (chunk: Buffer) => { output.append("stderr", chunk.toString()); });
  return { instance, output, unfollow };
}

function stopperOf({ instance, env, releaseGh, unfollow }: StopperInput): Stopper {
  return async (): Promise<void> => {
    releaseGh();
    unfollow();
    if (await isGroupStopped(instance, STOP_GRACE_MS)) removeEmptyMemoryBase(memoryBaseIn(env));
    else process.stderr.write(`loop-load: a process of the instance's group ${instance.pid} is still there after it was killed\n`);
  };
}

/** Waits for the instance of `start` to answer on its `port`, or to end first by code or by signal; on either failure calls its `stop` and throws what `startFailure` says, with the `output` it kept. */
export async function awaitAnswerOrExit(start: StartWait): Promise<void> {
  const failure = await startFailureOf(start);
  if (failure === null) return;
  await start.stop();
  throw new Error(failure);
}

/** What went wrong with the start of `port`'s `instance`, said with its `uiPort` and `output`: null when it answered and still runs. */
async function startFailureOf({ port, uiPort, instance, output }: Omit<StartWait, "stop">): Promise<string | null> {
  const reads: string[] = [];
  const hasTimedOut = await isWaitOver(port, instance, reads);
  const exit = exitOf(instance);
  if (exit === null && !hasTimedOut) return null;
  return startFailure({ waitedMs: START_WAIT_MS, lastRead: reads.at(-1) ?? "no read was made", exit, port, uiPort, output: output.text() });
}

/**
 * Waits for the instance at `port` to answer or end, and says whether the wait ran out.
 * @param port the instance's own port
 * @param instance the instance's child process
 * @param reads the report of each read of `/api/queue`, which this adds to
 * @returns true when the wait ran out before it answered or ended
 */
async function isWaitOver(port: number, instance: ChildProcess, reads: string[]): Promise<boolean> {
  try {
    await waitFor("the instance answering", answeredOrEnded(port, instance, reads));
    return false;
  } catch {
    return true;
  }
}

/**
 * The condition that the instance at `port` answers `/api/queue` with 200 or ends, reporting each read into `reads`.
 * @param port the instance's own port
 * @param instance the instance's child process
 * @param reads the report of each read, which this adds to
 * @returns the condition, which is checked again until it holds
 */
function answeredOrEnded(port: number, instance: ChildProcess, reads: string[]): Condition {
  return async () => {
    const read = await timedRead(port, "/api/queue");
    reads.push(read.status === 0 ? (read.error ?? "no answer") : String(read.status));
    return read.status === 200 || exitOf(instance) !== null;
  };
}

/** How the `child` ended, by code or by signal: null while it runs. PURE. */
export function exitOf(child: Pick<ChildProcess, "exitCode" | "signalCode">): string | null {
  if (child.exitCode !== null) return `exited ${child.exitCode}`;
  return child.signalCode === null ? null : `was killed by ${child.signalCode}`;
}

/** The message of an instance that did not start: when it ended, `exit` and its `output`; else what its `lastRead` of `/api/queue` saw after `waitedMs`, its `port` and `uiPort`, and its `output`. PURE. */
export function startFailure({ waitedMs, lastRead, exit, port, uiPort, output }: StartFailureFacts): string {
  if (exit !== null) return `the instance ${exit}: ${output}`;
  return `the instance did not answer /api/queue within ${waitedMs / 1000} s (its last read: ${lastRead}; ports ${port}/${uiPort}; still running: yes): ${output}`;
}

/** The last `OUTPUT_TAIL_BYTES` of an instance's stdout and stderr, each chunk's lines labelled by their stream, so a chatty instance cannot grow it without limit. */
export class OutputTail {
  private kept = "";

  append(stream: "stdout" | "stderr", chunk: string): void {
    this.kept = (this.kept + chunk.replaceAll(/^(?=.)/gm, () => `[${stream}] `)).slice(-OUTPUT_TAIL_BYTES);
  }

  text(): string {
    return this.kept.trim();
  }
}

/** A port from `pick` that is not `taken`: a port just let go may be given out again, and the instance refuses a host file whose two ports are one. */
export async function portApartFrom(taken: number, pick: PortPicker = freePort): Promise<number> {
  const port = await pick();
  return port === taken ? portApartFrom(taken, pick) : port;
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

/**
 * Keeps the instance, which leads a group of its own, ending with its caller, as it did in the caller's group: a signal that ends the caller (a person's Ctrl-C, a closed terminal, a
 * runner's SIGTERM) is passed to the instance's group, which shuts down as it would have, and the caller then ends of it as it would have; a caller that exits without stopping the
 * instance (a script that throws) sends its group SIGTERM. Answers how to stop following, which `stop` does. A SIGKILL of the caller reaches neither, as before.
 * A signal nothing else handles is sent to the caller again, so the caller ends as it would have without this handler.
 * @param instance the instance's child process
 */
function followCaller(instance: ChildProcess): Unfollow {
  const pgid = instance.pid;
  if (pgid === undefined) return () => undefined;
  return followGroupOf(pgid);
}

function followGroupOf(pgid: number): Unfollow {
  const onExit = (): void => { signalGroup(pgid, "SIGTERM"); };
  const handlers = CALLER_ENDING_SIGNALS.map((signal) => [signal, groupEnderOf(pgid, signal, () => unfollow())] as const);
  const unfollow = (): void => {
    process.removeListener("exit", onExit);
    for (const [signal, handler] of handlers) process.removeListener(signal, handler);
  };
  process.once("exit", onExit);
  for (const [signal, handler] of handlers) process.once(signal, handler);
  return unfollow;
}

function groupEnderOf(pgid: number, signal: NodeJS.Signals, unfollow: Unfollow): SignalHandler {
  return (): void => {
    unfollow();
    signalGroup(pgid, signal);
    if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
  };
}

/**
 * The result as a person reads it: a line per route, the loop's reading and the worst sites. PURE.
 * @param result the run's result
 * @param result.routes each read route's times and statuses
 * @param result.health the instance's last health answer, or null
 * @param result.rounds how many rounds were made
 * @param result.ghCalls how many `gh` calls the sweeps made
 * @param result.pass whether the run passed
 */
export function report({ routes, health, rounds, ghCalls, pass }: Result): string {
  const sites = (health?.blocking.slice(0, 5) ?? []).map((site) => `  ${site.site} (${site.program}): ${site.count} calls, ${site.totalMs} ms in all, the longest ${site.maxMs} ms`);
  const lines = [
    `${rounds} of ${ROUNDS} rounds of every read in ${READS_FOR_MS / 1000} s, with a ${GH_SECONDS} s gh, a ${HERDR_SECONDS * 1000} ms herdr and the sweeps every ${SWEEP_MS} ms (${ghCalls} gh calls):`, "",
    "route                     p50 ms   p99 ms   max ms   status",
    ...routeLines(routes),
    "", ...loopLines(health),
    "", "the five sites that held the board loop the longest:", ...sites,
    "", verdictLine({ pass }),
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * The last line of a report: whether the run passed, and what it measured.
 * @param result the run's result, whose `pass` says whether it passed
 */
function verdictLine(result: Pick<Result, "pass">): string {
  return result.pass ? `PASS: every read the request thread answers has a p99 under ${READ_LIMIT_MS} ms, it spawned nothing synchronously, and the board thread held its loop ${HOLD_MS} ms or more 0 times`
      : `FAIL: a read's p99 is ${READ_LIMIT_MS} ms or more, the request thread spawned synchronously, the board thread held its loop (syncHolds.lastHour is not 0), or the rounds did not all fit in ${READS_FOR_MS / 1000} s`;
}

function routeLines(routes: readonly RouteTimes[]): string[] {
  const lines: string[] = [];
  for (const { route, p50Ms, p99Ms, maxMs, statuses } of routes) {
    const mark = BOARD_THREAD_ROUTES.includes(route) ? "   board thread, not bounded" : (p99Ms >= READ_LIMIT_MS ? "   OVER" : "");
    lines.push(`${route.padEnd(25)} ${String(p50Ms).padStart(6)}   ${String(p99Ms).padStart(6)}   ${String(maxMs).padStart(6)}   ${statuses.join(",")}${mark}`);
  }
  return lines;
}

/**
 * One line of a loop's reading: its p50, p99 and max, and the window it was read over. PURE.
 * @param name what the loop is called in the line
 * @param loop the loop's reading
 */
const loopLine = (name: string, loop: LoopReading): string => `${name}: p50 ${loop.p50Ms} ms, p99 ${loop.p99Ms} ms, max ${loop.maxMs} ms over ${Math.round(loop.windowMs / 1000)} s`;

/**
 * The loop lines of a health answer: the request thread's and the board thread's, or the one thread's. PURE.
 * @param health the instance's last health answer, or null
 */
function loopLines(health: Health | null): string[] {
  if (health === null) return ["the instance answered no /api/health"];
  if (!("requests" in health.loop)) return [loopLine("the instance's loop", health.loop.board)];
  const split = health as RequestHealthView;
  return [loopLine("the request thread's loop", split.loop.requests), loopLine("the board thread's loop", split.loop.board),
    `the board snapshot was ${split.boardSnapshotAgeMs} ms old; the request thread made ${split.requestThreadSyncCalls} synchronous spawns after it listened`,
    `the board thread held its loop ${syncHoldsOf(health) ?? "an unread number of"} times for ${HOLD_MS} ms or more (syncHolds.lastHour)`];
}
