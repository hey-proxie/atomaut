// @ts-check
// module: the host's health for a person (A11-478) -- `GET /api/host`: its load against its cores, each agent-org service's state, what the last auto-update saw, and its memory with the runs that use most of it (HEY-141)
//
// READ ONLY, AND APART FROM `/api/health`. `/api/health` is the watchdog's probe, and a `systemctl` call per service there would slow the probe that decides restarts; `board_status` reads this route beside it. The load and
// cores are the figures `fill` judges a hold by (`pool-start.ts`), each service's state is `serviceState`'s (`agent-org service status`), and the update is the status file `doctor`'s `update lag` reads. A service whose
// state cannot be read is `unknown`, with why, so one bad unit does not lose the others.
//
// THE BOARD THREAD ANSWERS IT, SO NO CALL HERE IS SYNCHRONOUS. Each service's `launchctl` or `systemctl` call is made asynchronously (`serviceStateAsync`), together, each within {@link STATE_MS}: six `spawnSync`
// calls would hold the board's loop on every read. The ticket hook refuses this path to every run (`BOARD_HOST_ROUTE_REFUSAL`).
import { execFile } from "node:child_process";
import { availableParallelism, homedir, loadavg } from "node:os";
import { defaultServiceDeps, type RunResult, SERVICE_NAMES, type ServiceName, type ServiceState, serviceStateAsync } from "../install/service.ts";
import { readUpdateStatus, type StatusFile, updateStatusPath } from "../install/update-safety.ts";
import { type HostMemory, type MemoryReading, readLiveMemory } from "./host-memory/reading.ts";
import { runLabel } from "./host-memory/words.ts";

/** One service: its state, or `unknown` with why. */
export type ServiceRow = Readonly<{ name: ServiceName; state: ServiceState | "unknown"; why?: string }>;

/** One run by the memory it uses: its ticket's key, or its unit for a run that is no ticket's (`runLabel`). */
export type HostRun = Readonly<{ run: string; bytes: number }>;

/** What `GET /api/host` answers: the 1, 5 and 15 minute load, the cores `fill` counts, every service of `SERVICE_NAMES`, the update status file as read, and the memory with the {@link RUNS_LISTED} runs that use most of it. A board from before HEY-141 serves no `memory` and no `runs`. */
export type HostRead = Readonly<{ load: readonly number[]; cores: number; services: readonly ServiceRow[]; update: StatusFile; memory?: HostMemory | Readonly<{ unavailable: string }>; runs?: readonly HostRun[] }>;

/** How many runs the read names. */
const RUNS_LISTED = 3;

/** What the read reads through. */
export type HostDeps = Readonly<{ load: () => readonly number[]; cores: () => number; state: (name: ServiceName) => Promise<ServiceState>; update: () => StatusFile; memory: () => Promise<MemoryReading> }>;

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
  const [services, memory] = await Promise.all([Promise.all(SERVICE_NAMES.map((name) => serviceRow(deps, name))), deps.memory()]);
  return { load: deps.load(), cores: deps.cores(), services, update: deps.update(), ...memoryOf(memory) };
}

/** The state of the service `name` as `deps` read it, or `unknown` with why. */
async function serviceRow(deps: HostDeps, name: ServiceName): Promise<ServiceRow> {
  try {
    return { name, state: await deps.state(name) };
  } catch (err) {
    return { name, state: "unknown", why: String((err as Error)?.message ?? err) };
  }
}

/** `reading` as the route answers it: the host's figures, and the runs that use most. PURE. */
function memoryOf(reading: MemoryReading): Pick<HostRead, "memory" | "runs"> {
  if ("unavailable" in reading) return { memory: reading, runs: [] };
  const { runs, ...memory } = reading;
  return { memory, runs: runs.slice(0, RUNS_LISTED).map((run) => ({ run: runLabel(run), bytes: run.bytes })) };
}

/** This machine's load, cores, services, update status file and memory. */
export function defaultHostDeps(): HostDeps {
  const service = defaultServiceDeps();
  return { load: loadavg, cores: availableParallelism, state: (name) => serviceStateAsync(name, service, stateCall), update: () => readUpdateStatus(updateStatusPath(process.env, homedir())), memory: readLiveMemory };
}

/** `launchctl` or `systemctl` run asynchronously within {@link STATE_MS}; a call that cannot start, or does not finish, THROWS. Each command is named literally. */
function stateCall(file: "launchctl" | "systemctl", args: readonly string[]): Promise<RunResult> {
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
