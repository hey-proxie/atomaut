// @ts-check
import { availableParallelism, homedir, loadavg } from "node:os";

import { readCompileCache } from "../../compile-cache/status.ts";
import type { RunResult, ServiceName } from "../../install/service.ts";
import { defaultServiceDependencies, SERVICE_NAMES, serviceStateAsync } from "../../install/service.ts";
import { readUpdateStatus, updateStatusPath } from "../../install/update/update-safety.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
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
import { keptPart } from "./host-read/kept-part.ts";
import type { Bound, Kept, KeptRead } from "./host-read/kept-part.types.ts";
import type { DefaultReaders, HostDependencies, HostPartName, HostRead, HostReader, HostRouteDependencies, PartField, PartRead, PressureRead, PressureSource, ProcessorPart, ServicePart, ServiceRow, Services, ServicesRead, StaleHostPart, TokenRead } from "./host-route.types.ts";

/** The longest one service's state call may take before it is answered as failed. */
const STATE_MS = 5000;

/** The longest `/api/host` waits for a part that runs a program or reads files: half the second it has to answer in (HEY-660). */
export const PART_BOUND_MS = 500;
const ROUTE_BOUND: Bound = { boundMs: PART_BOUND_MS, now: Date.now };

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
 * The host as it stands, through `dependencies`, read once.
 * @param dependencies what the host is read through
 */
export async function readHost(dependencies: HostDependencies = defaultHostDependencies()): Promise<HostRead> {
  return hostReader(dependencies)();
}

/**
 * A reader of the host that a board keeps: every part that runs a program or reads files is read at once, shared between callers and bounded, and a part that is late is answered with its last reading.
 * The load, the cores and the pressure are in memory, and are read on every call.
 * @param dependencies what the host is read through
 * @param bound the longest wait for a part, and the clock
 */
export function hostReader(dependencies: HostDependencies, bound: Bound = ROUTE_BOUND): HostReader {
  const parts = partsOf(dependencies, bound);
  return async () => {
    const [services, compileCache, reviewLimits, claudeLimits, githubLine] = await Promise.all([parts.services(), parts.compileCache(), parts.reviewLimits?.(), parts.claudeLimits?.(), parts.githubLine?.()]);
    const stale = staleParts({ services: services.part, compileCache, reviewLimits, claudeLimits, githubLine });
    return { load: dependencies.load(), cores: dependencies.cores(), services: services.rows, update: dependencies.update(), ...fieldOf("compileCache", compileCache), ...fieldOf("reviewLimits", reviewLimits), ...fieldOf("claudeLimits", claudeLimits),
      ...(dependencies.pressure !== undefined && { pressure: dependencies.pressure() }), ...fieldOf("githubLine", githubLine), ...(stale.length > 0 && { stale }) };
  };
}

/** Each part of `dependencies` that runs a program or reads files, kept within `bound`. */
function partsOf(dependencies: HostDependencies, bound: Bound) {
  const kept = <Value>(read: PartRead<Value> | undefined): KeptRead<Value> | undefined => (read === undefined ? undefined : keptPart(read, bound));
  return {
    services: keptServices(dependencies, bound), compileCache: keptPart(() => dependencies.compileCache(), bound),
    reviewLimits: kept(dependencies.reviewLimits), claudeLimits: kept(dependencies.claudeLimits), githubLine: kept(dependencies.githubLine),
  };
}

/** The field `name` of the answer, left out when its `part` has no reading, or the reading says there is none. PURE. */
function fieldOf<Name extends HostPartName, Value>(name: Name, part: Kept<Value> | undefined): PartField<Name, Value> {
  const value = part?.reading?.value;
  return (value === undefined || value === null ? {} : { [name]: value }) as PartField<Name, Value>;
}

/** The `parts` that were not read for this answer, each with when its reading was made. PURE. */
function staleParts(parts: Readonly<Partial<Record<HostPartName, Kept<unknown>>>>): StaleHostPart[] {
  const late = (Object.entries(parts) as [HostPartName, Kept<unknown> | undefined][]).filter((entry): entry is [HostPartName, Kept<unknown>] => entry[1]?.isFresh === false);
  return late.map(([part, { reading, why }]) => ({ part, at: reading?.at ?? null, ...(why !== undefined && { why }) }));
}

/** The state of each service of `dependencies`, each kept within `bound` on its own, so that one hung unit does not hold back the others'. */
function keptServices(dependencies: HostDependencies, bound: Bound): ServicesRead {
  const kept = SERVICE_NAMES.map((name) => ({ name, read: keptPart(() => serviceRow(dependencies, name), bound) }));
  return async () => servicesOf(await Promise.all(kept.map(async ({ name, read }) => ({ name, part: await read() }))));
}

/** The rows of the `services` read, and what they are as one part. PURE. */
function servicesOf(services: readonly ServicePart[]): Services {
  const rows = services.map(({ name, part }): ServiceRow => part.reading?.value ?? { name, state: "unknown", why: "still being read" });
  return { rows, part: onePart(rows, services.map(({ part }) => part)) };
}

/** The `rows` of the `parts` as one part: fresh when each is, and otherwise dated by the oldest reading among the late ones, none when one of them has none. PURE. */
function onePart(rows: ServiceRow[], parts: readonly Kept<ServiceRow>[]): Kept<ServiceRow[]> {
  const late = parts.filter((part) => !part.isFresh);
  const times = (late.length === 0 ? parts : late).map((part) => part.reading?.at ?? null);
  const at = times.includes(null) ? null : Math.min(...(times as number[]));
  return { reading: at === null ? null : { value: rows, at }, isFresh: late.length === 0 };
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
 * `launchctl` or `systemctl` run within {@link STATE_MS}; a call that cannot start, or does not finish, THROWS.
 * It goes through `realExecAsync`, which starts it on the program thread: starting a program from the board's large process held its thread for over a second (HEY-660).
 * @param program which command to run
 * @param commandArguments the command's arguments
 * @param exec what runs it
 */
export async function stateCall(program: "launchctl" | "systemctl", commandArguments: readonly string[], exec: typeof realExecAsync = realExecAsync): Promise<RunResult> {
  const { status, stdout, stderr, spawnError } = await exec(program, commandArguments, { timeoutMs: STATE_MS, countedByCaller: true });
  if (spawnError?.includes("ETIMEDOUT")) throw new Error(`did not answer within ${STATE_MS / 1000} s`);
  if (status === null) throw new Error(spawnError ?? `${program} was stopped before it answered`);
  return { status, stdout, stderr };
}
