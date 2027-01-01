// @ts-check
import { execFile } from "node:child_process";
import { availableParallelism, homedir, loadavg } from "node:os";

import { readCompileCache } from "../../compile-cache/status.ts";
import type { RunResult, ServiceName } from "../../install/service.ts";
import { defaultServiceDependencies, SERVICE_NAMES, serviceStateAsync } from "../../install/service.ts";
import { readUpdateStatus, updateStatusPath } from "../../install/update/update-safety.ts";
import { readGithubLine } from "../github-line/state.ts";
import { runLabel } from "../host-memory/words.ts";
import { mostRunnable } from "../host-pressure/host-readings/runnable.ts";
import { heavyServices, serviceTokens, unleasedServices } from "../host-pressure/resource-use/services.ts";
import type { HostSample } from "../host-pressure/sample.types.ts";
import { isOverloaded } from "../host-pressure/state.ts";
import type { SetAside } from "../host-pressure/state.types.ts";
import { freeTokens } from "../jobserver/booking/ledger.ts";
import { runCores } from "../jobserver/booking/run-cores.ts";
import { reserveOf } from "../jobserver/budget.ts";
import type { Ledger } from "../jobserver/index.types.ts";
import { ticketStateDirectoryOf } from "../jobserver/ticket-state-directory.ts";
import type { DefaultReaders, ExecCallback, ExecFailure, HostDependencies, HostRead, HostRouteDependencies, PressureRead, PressureSource, ProcessorPart, RunReject, RunResolve, ServiceRow, TokenRead } from "./host-route.types.ts";

/** The longest one service's state call may take before it is answered as failed. */
const STATE_MS = 5000;

/**
 * A source of `sample` judged `state`, with the board's `share` of its load, the starts `held` and the runs `frozen`, and the `ledger` and `runs` that hold the tokens, as the route answers it. PURE.
 * @param given what the pressure is made of
 * @param given.sample the last sample of the host
 * @param given.state the pressure state, null when not yet judged
 * @param given.ledger the tokens the live leases hold
 * @param given.runs the live runs, 0 for none
 * @param given.share the board's share of the load, null for none
 * @param given.held the starts that wait to fit the host
 * @param given.frozen the runs frozen for the host
 * @param given.forcedSaves what forces the disk's saves, absent on a calm disk
 */
export function pressureRead({ sample, state, ledger, runs = 0, share, forcedSaves, held, frozen }: PressureSource): PressureRead {
  const waiting = { held: held.map(({ run, wait, brief }) => ({ run, reason: wait, brief })), frozen: frozen.map((run) => ({ run: runLabel(run), since: run.since, bytes: run.bytes })) };
  if (state === null || "unavailable" in sample) return { ...waiting, unavailable: "unavailable" in sample ? sample.unavailable : "the host has not been judged yet" };
  const { psi, availableBytes, totalBytes, swapTotalBytes, swapFreeBytes, load, cores } = sample;
  return { ...waiting, state: state.state, psi, availableBytes, totalBytes, swapUsedBytes: swapTotalBytes - swapFreeBytes, swapTotalBytes, load, cores, services: heavyServices(sample.services), tokens: tokenRead(ledger, runs, sample), board: { share: share ?? null, setAside: state.setAside ?? [] }, ...processorRead(sample, state.setAside ?? []), ...(forcedSaves !== undefined && { forcedSaves }) };
}

/** What the brake on the load goes by on the host of `sample`, with what was `setAside` as the board's own: nothing when the share in use is not known. PURE. */
function processorRead(sample: HostSample, setAside: readonly SetAside[]): ProcessorPart {
  const { inUse, runnable, scopes, load, cores } = sample;
  if (inUse === undefined) return {};
  const most = mostRunnable(scopes);
  const isHolding = !setAside.includes("load") && isOverloaded({ load, cores }, inUse);
  return { processors: { inUse, isHolding, runnable: runnable ?? null, most: most === null ? null : { run: runLabel(most), runnable: most.runnable } } };
}

/**
 * What holds the tokens of the host of `sample`, which `ledger` and the `runs` live hold. PURE.
 * @param ledger the leases that hold tokens
 * @param runs the live runs
 * @param sample the last sample of the host
 */
function tokenRead(ledger: Ledger, runs: number, sample: HostSample): TokenRead {
  const leases = ledger.map(({ name, unit, service = "a shell", jobs, memoryBytes }) => ({ name, holder: unit === null ? service : runLabel({ unit }), jobs, memoryBytes })).toSorted((a, b) => b.jobs - a.jobs);
  const held = runCores(ledger, sample, runs);
  return { cores: sample.cores, free: freeTokens(ledger, sample, held), reserve: reserveOf(sample), runs, runCores: held, services: serviceTokens(unleasedServices(ledger, sample.services)), leases };
}

/**
 * `GET /api/host`: the host's health. Undefined for any other request. Read only.
 * `/api/health` is the watchdog's probe, and a systemctl call per service there would slow the probe that decides restarts, so this route is read apart from it. The ticket hook refuses this path to every run.
 * @param dependencies what the route reads through
 * @param method the request's method
 * @param path the request's path
 */
export async function hostRoute(dependencies: HostRouteDependencies, method: string, path: string): Promise<[number, unknown] | undefined> {
  if (method !== "GET" || path !== "/api/host") return undefined;
  return [200, await (dependencies.host ?? readHost)()];
}

/**
 * The host as it stands, through `dependencies`, every service's state read at once.
 * @param dependencies what the host is read through
 */
export async function readHost(dependencies: HostDependencies = defaultHostDependencies()): Promise<HostRead> {
  const [services, compileCache, reviewLimits, claudeLimits, githubLine] = await Promise.all([Promise.all(SERVICE_NAMES.map((name) => serviceRow(dependencies, name))), dependencies.compileCache(), dependencies.reviewLimits?.(), dependencies.claudeLimits?.(), dependencies.githubLine?.()]);
  return { load: dependencies.load(), cores: dependencies.cores(), services, update: dependencies.update(), compileCache, ...(reviewLimits !== undefined && { reviewLimits }), ...(claudeLimits && { claudeLimits }), ...(dependencies.pressure !== undefined && { pressure: dependencies.pressure() }), ...(githubLine && { githubLine }) };
}

/**
 * The state of the service `name` as `dependencies` read it, or `unknown` with why. A service whose state cannot be read is unknown, so one bad unit does not lose the others.
 * @param dependencies what the host is read through
 * @param name the service to read
 */
async function serviceRow(dependencies: HostDependencies, name: ServiceName): Promise<ServiceRow> {
  try {
    return { name, state: await dependencies.state(name) };
  } catch (error) {
    return { name, state: "unknown", why: String((error as Error)?.message ?? error) };
  }
}

/**
 * This machine's load, cores, services, update and compile cache status files, with the `pressure` the board's jobserver reads.
 * @param readers the board's own readers
 * @param readers.pressure the board's pressure reader, absent on a board with no jobserver
 * @param readers.limits `reviewLimits` of the reviewer's plan, absent on a board with no atomic reviewer, and `claudeLimits` of Claude's, absent where no board's runs are read
 */
export function defaultHostDependencies({ pressure, ...limits }: DefaultReaders = {}): HostDependencies {
  const service = defaultServiceDependencies();
  return { load: loadavg, cores: availableParallelism, state: (name) => serviceStateAsync(name, service, stateCall), update: () => readUpdateStatus(updateStatusPath(process.env, homedir())), compileCache: () => readCompileCache(process.env, homedir()), githubLine: () => readGithubLine(ticketStateDirectoryOf(process.env)), ...(pressure !== undefined && { pressure }), ...limits };
}

/**
 * `launchctl` or `systemctl` run asynchronously within {@link STATE_MS}; a call that cannot start, or does not finish, THROWS. Each command is named literally.
 * Six spawnSync calls would hold the board's loop on every read, so no call here is synchronous.
 * @param file which command to run
 * @param commandArguments the command's arguments
 */
export function stateCall(file: "launchctl" | "systemctl", commandArguments: readonly string[]): Promise<RunResult> {
  const options = { encoding: "utf8", timeout: STATE_MS } as const;
  return new Promise((done, fail) => {
    const settle = settlerOf(done, fail);
    if (file === "launchctl") execFile("launchctl", [...commandArguments], options, settle);
    else execFile("systemctl", [...commandArguments], options, settle);
  });
}

/** Settles `done` or `fail` with what a command's callback reports. */
function settlerOf(done: RunResolve, fail: RunReject): ExecCallback {
  return (failure, stdout, stderr) => {
    try {
      done(resultOf(failure, stdout, stderr));
    } catch (error) {
      fail(error);
    }
  };
}

/**
 * A result as `runWithin` gives it, from an asynchronous call's outcome. PURE.
 * @param error the call's error, null when it succeeded
 * @param stdout what the command printed
 * @param stderr what the command printed to its error stream
 */
function resultOf(error: ExecFailure | null, stdout: string, stderr: string): RunResult {
  if (error === null) return { status: 0, stdout, stderr };
  if (error.killed === true) throw new Error(`did not answer within ${STATE_MS / 1000} s`);
  if (typeof error.code !== "number") throw error;
  return { status: error.code, stdout, stderr };
}
