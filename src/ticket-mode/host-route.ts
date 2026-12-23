// @ts-check
// module: the host's health for a person (A11-478) -- `GET /api/host`: its load against its cores, each atomaut service's state, what the last auto-update saw, the compile cache's figures (HEY-320), and its pressure with what waits to fit it and what is frozen (HEY-143)
//
// READ ONLY, AND APART FROM `/api/health`. `/api/health` is the watchdog's probe, and a `systemctl` call per service there would slow the probe that decides restarts; `board_status` reads this route beside it. The load and
// cores are the figures `fill` judges a hold by (`pool-start.ts`), each service's state is `serviceState`'s (`atomaut service status`), and the update is the status file `doctor`'s `update lag` reads. A service whose
// state cannot be read is `unknown`, with why, so one bad unit does not lose the others.
//
// THE BOARD THREAD ANSWERS IT, SO NO CALL HERE IS SYNCHRONOUS. Each service's `launchctl` or `systemctl` call is made asynchronously (`serviceStateAsync`), together, each within {@link STATE_MS}: six `spawnSync`
// calls would hold the board's loop on every read. The ticket hook refuses this path to every run (`BOARD_HOST_ROUTE_REFUSAL`).
import { execFile } from "node:child_process";
import { availableParallelism, homedir, loadavg } from "node:os";
import { type CompileCacheRead, readCompileCache } from "../compile-cache/status.ts";
import { defaultServiceDeps, type RunResult, SERVICE_NAMES, type ServiceName, type ServiceState, serviceStateAsync } from "../install/service.ts";
import { readUpdateStatus, type StatusFile, updateStatusPath } from "../install/update-safety.ts";
import type { BoardShare } from "./board-load/share.ts";
import type { Psi } from "./host-pressure/psi.ts";
import type { HostSample, Resource, Sample } from "./host-pressure/sample.ts";
import { heavyServices, serviceTokens, unleasedServices } from "./host-pressure/services.ts";
import { reserveOf, type Reserve } from "./jobserver/budget.ts";
import { freeTokens, type Ledger } from "./jobserver/ledger.ts";
import type { Pressure, PressureState, SetAside } from "./host-pressure/state.ts";
import { runLabel } from "./host-memory/words.ts";

/** One service: its state, or `unknown` with why. */
export type ServiceRow = Readonly<{ name: ServiceName; state: ServiceState | "unknown"; why?: string }>;

/** A start that waits to fit the host, by what it is called: why, in full and in a few words. */
export type HeldStart = Readonly<{ run: string; reason: string; brief: string }>;

/** A frozen run: its ticket's key, or its unit for a run that is no ticket's (`runLabel`), since when, and what it used. */
export type FrozenHost = Readonly<{ run: string; since: number; bytes: number }>;

/** A service outside the runs that holds a token (HEY-143): its unit, what it uses now and the most it lately used. */
export type HostService = Readonly<{ service: string; bytes: number; recentBytes: number }>;

/** A lease as `board_status` says it: its name, who holds it (a run's ticket key or its unit, a service's name, `a shell` for a person's), and what it holds. */
export type LeaseHolder = Readonly<{ name: string; holder: string; jobs: number; memoryBytes: number }>;

/** What holds the CPU tokens (HEY-156; an older board serves none): the cores, how many are free, what is kept for short work, the live runs and heavy services that hold one each, and the leases. */
export type TokenRead = Readonly<{ cores: number; free: number; reserve: Reserve; runs: number; services: number; leases: readonly LeaseHolder[] }>;

/** The board's part in the pressure (HEY-274; an older board serves none): its share of the disk's writes and the CPU used, and what was set aside as its own, for which no start is held. */
export type BoardPart = Readonly<{ share: BoardShare | null; setAside: readonly SetAside[] }>;

/** The host's pressure: its figures and heavy services, or why it cannot be read; with the starts that wait to fit it and the runs frozen for it. */
export type PressureRead = Readonly<{ held: readonly HeldStart[]; frozen: readonly FrozenHost[] }> & (Readonly<{ unavailable: string }> | Readonly<{
  state: Pressure; psi: Readonly<Record<Resource, Psi>>; availableBytes: number; totalBytes: number; swapUsedBytes: number; swapTotalBytes: number; load: number; cores: number; services: readonly HostService[]; tokens?: TokenRead; board?: BoardPart;
}>);

/** What `GET /api/host` answers: the 1, 5 and 15 minute load, the cores `fill` counts, every service of `SERVICE_NAMES`, the update status file as read, the compile cache's status file as read (an older board serves none), and the pressure. A board with no jobserver serves no `pressure`. */
export type HostRead = Readonly<{ load: readonly number[]; cores: number; services: readonly ServiceRow[]; update: StatusFile; compileCache?: CompileCacheRead; pressure?: PressureRead }>;

/** What the read reads through. `pressure` is absent on a board with no jobserver. */
export type HostDeps = Readonly<{ load: () => readonly number[]; cores: () => number; state: (name: ServiceName) => Promise<ServiceState>; update: () => StatusFile; compileCache: () => Promise<CompileCacheRead>; pressure?: () => PressureRead }>;

/** What the pressure is made of: the last sample and its state, what waits to fit, and what is frozen. */
export type PressureSource = Readonly<{ sample: Sample; state: PressureState | null; ledger: Ledger; runs?: number; share?: BoardShare | null; held: readonly (Readonly<{ run: string; wait: string; brief: string }>)[]; frozen: readonly Readonly<{ unit: string; since: number; bytes: number }>[] }>;

/** A source of `sample` judged `state`, with the board's `share` of its load, the starts `held` and the runs `frozen`, and the `ledger` and `runs` that hold the tokens, as the route answers it. PURE. */
export function pressureRead({ sample, state, ledger, runs = 0, share = null, held, frozen }: PressureSource): PressureRead {
  const waiting = { held: held.map(({ run, wait, brief }) => ({ run, reason: wait, brief })), frozen: frozen.map((run) => ({ run: runLabel(run), since: run.since, bytes: run.bytes })) };
  if ("unavailable" in sample || state === null) return { ...waiting, unavailable: "unavailable" in sample ? sample.unavailable : "the host has not been judged yet" };
  const { psi, availableBytes, totalBytes, swapTotalBytes, swapFreeBytes, load, cores } = sample;
  return { ...waiting, state: state.state, psi, availableBytes, totalBytes, swapUsedBytes: swapTotalBytes - swapFreeBytes, swapTotalBytes, load, cores, services: heavyServices(sample.services), tokens: tokenRead(ledger, runs, sample), board: { share, setAside: state.setAside ?? [] } };
}

/** What holds the tokens of the host of `sample`, which `ledger` and the `runs` live hold. PURE. */
function tokenRead(ledger: Ledger, runs: number, sample: HostSample): TokenRead {
  const leases = ledger.map(({ name, unit, service, jobs, memoryBytes }) => ({ name, holder: unit === null ? service ?? "a shell" : runLabel({ unit }), jobs, memoryBytes })).sort((a, b) => b.jobs - a.jobs);
  return { cores: sample.cores, free: freeTokens(ledger, sample, runs), reserve: reserveOf(sample), runs, services: serviceTokens(unleasedServices(ledger, sample.services)), leases };
}

/** The longest one service's state call may take before it is answered as failed. */
const STATE_MS = 5_000;

/** What the route reads through: the host reader (the real one when absent). */
export type HostRouteDeps = Readonly<{ host?: () => Promise<HostRead> }>;

/** `GET /api/host`: the host's health. Undefined for any other request. */
export async function hostRoute(deps: HostRouteDeps, method: string, path: string): Promise<[number, unknown] | undefined> {
  if (method !== "GET" || path !== "/api/host") return undefined;
  return [200, await (deps.host ?? readHost)()];
}

/** The host as it stands, through `deps`, every service's state read at once. */
export async function readHost(deps: HostDeps = defaultHostDeps()): Promise<HostRead> {
  const [services, compileCache] = await Promise.all([Promise.all(SERVICE_NAMES.map((name) => serviceRow(deps, name))), deps.compileCache()]);
  return { load: deps.load(), cores: deps.cores(), services, update: deps.update(), compileCache, ...(deps.pressure === undefined ? {} : { pressure: deps.pressure() }) };
}

/** The state of the service `name` as `deps` read it, or `unknown` with why. */
async function serviceRow(deps: HostDeps, name: ServiceName): Promise<ServiceRow> {
  try {
    return { name, state: await deps.state(name) };
  } catch (err) {
    return { name, state: "unknown", why: String((err as Error)?.message ?? err) };
  }
}

/** This machine's load, cores, services, update and compile cache status files, with the `pressure` the board's jobserver reads. */
export function defaultHostDeps(pressure?: () => PressureRead): HostDeps {
  const service = defaultServiceDeps();
  return { load: loadavg, cores: availableParallelism, state: (name) => serviceStateAsync(name, service, stateCall), update: () => readUpdateStatus(updateStatusPath(process.env, homedir())), compileCache: () => readCompileCache(process.env, homedir()), ...(pressure === undefined ? {} : { pressure }) };
}

/** `launchctl` or `systemctl` run asynchronously within {@link STATE_MS}; a call that cannot start, or does not finish, THROWS. Each command is named literally. */
export function stateCall(file: "launchctl" | "systemctl", args: readonly string[]): Promise<RunResult> {
  const options = { encoding: "utf8", timeout: STATE_MS } as const;
  return new Promise((done, fail) => {
    const settle = (err: Error | null, stdout: string, stderr: string) => {
      try {
        done(resultOf(err, stdout, stderr));
      } catch (refused) {
        fail(refused);
      }
    };
    if (file === "launchctl") execFile("launchctl", [...args], options, settle);
    else execFile("systemctl", [...args], options, settle);
  });
}

/** A result as `runWithin` gives it, from an asynchronous call's outcome. PURE. */
function resultOf(err: (Error & { code?: unknown; killed?: boolean }) | null, stdout: string, stderr: string): RunResult {
  if (err === null) return { status: 0, stdout, stderr };
  if (err.killed === true) throw new Error(`did not answer within ${STATE_MS / 1000} s`);
  if (typeof err.code !== "number") throw err;
  return { status: err.code, stdout, stderr };
}
