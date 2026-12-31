// @ts-check
/** Starting a process: what is recorded of it, what refuses it, and the transient unit it runs in. */
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import { NO_SESSION_BUS,SESSION_BUS_ENV } from "../../../lib/processes/session-bus.ts";
import type { ProcessDependencies, Startable } from "../command.types.ts";
import { moveLogAside } from "../output-log.ts";
import type { Owned } from "../owner.types.ts";
import { allRecords, processUnit, writeSpec, writeState } from "../record.ts";
import type { ProcessSpec, ProcessState } from "../record.types.ts";
import { PASSED_ENV } from "../request.ts";
import type { StartRequest } from "../request.types.ts";
import { isLive,liveUnits } from "./live-units.ts";
import { RefusalError } from "./refusal.ts";
import type { UnitArgumentsOptions } from "./starting.types.ts";

/** The most processes of one ticket that live at once. */
const MAX_LIVE = 8;
/** How long after its limit systemd itself ends a unit whose supervisor hangs. */
const BACKSTOP_MS = 60_000;
const MS_PER_SECOND = 1000;

const SUPERVISOR = fileURLToPath(new URL("../supervise-main.ts", import.meta.url));

/**
 * Start the process of `startable`, over `dependencies`, for the ticket `owned`, unless it may not be, with a record and a log of its own.
 * @param dependencies the machine and the streams the command uses
 * @param owned the ticket the process is for
 * @param startable the process to start, its folder and its spec
 */
export async function startNew(dependencies: ProcessDependencies, owned: Owned, startable: Startable): Promise<void> {
  const { dir: directory, spec } = startable;
  await refuseUnstartable(dependencies, owned, spec);
  moveLogAside(directory);
  writeSpec(directory, spec);
  await launch(dependencies, owned.key, { dir: directory, spec });
}

/** What is `asked`, as it is recorded, with its `dir` read from `cwd` and its limit of `limitMs` from now, by the clock of `machine`. */
export function specOf({ limitMs, dir, ...asked }: StartRequest, { cwd, machine }: ProcessDependencies): ProcessSpec {
  const startedAt = machine.now();
  return { ...asked, dir: resolve(cwd, dir), startedAt, deadline: startedAt + limitMs };
}

/**
 * THROWS {@link RefusalError} when `spec` may not be started over `deps` for the ticket `key` now.
 * @param dependencies the machine and the streams the command uses
 */
async function refuseUnstartable(dependencies: ProcessDependencies, { key }: Owned, spec: ProcessSpec): Promise<void> {
  const live = await liveUnits(dependencies);
  if (live.includes(processUnit(key, spec.name))) throw new RefusalError(`${key} already has a live process ${spec.name}: use \`atomaut process restart ${spec.name}\`, or stop it first`);
  refuseTooMany(live, key);
  if (!isFolder(spec.dir)) throw new RefusalError(`${spec.dir} is not a folder`);
  refuseMissingEnvironment(dependencies, spec);
  for (const port of spec.ports) await refuseTakenPort(dependencies, port, live);
}

/** THROWS {@link RefusalError} when as many of the `live` units are the ticket `key`'s as a ticket may have. */
export function refuseTooMany(live: readonly string[], key: string): void {
  const count = live.filter((unit) => unit.startsWith(processUnit(key, "").replace(/\.service$/, ""))).length;
  if (count >= MAX_LIVE) throw new RefusalError(`${key} already has ${count} live processes, the most a ticket may have: stop one first`);
}

const isFolder = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();

/** THROWS {@link RefusalError} when a variable `spec` names is not set in `env`, the caller's shell. */
export function refuseMissingEnvironment({ env }: ProcessDependencies, spec: ProcessSpec): void {
  const missing = spec.env.filter((name) => env[name] === undefined);
  if (missing.length > 0) throw new RefusalError(`${missing.join(", ")} is not set in this shell, and the process ${spec.name} is given it by name`);
}

/** THROWS {@link RefusalError} when `port` cannot be bound on `machine`, naming the ticket process recorded under `stateDir` that declares it when one of the `live` units does. */
async function refuseTakenPort({ machine, stateDir }: ProcessDependencies, port: number, live: readonly string[]): Promise<void> {
  const problem = await machine.portProblem(port);
  if (problem === null) return;
  const holder = allRecords(stateDir).records.find(({ key, spec }) => live.includes(processUnit(key, spec.name)) && spec.ports.includes(port));
  throw new RefusalError(`${problem}${holder === undefined ? "" : ` by ${holder.key}'s process ${holder.spec.name}`}: nothing was started`);
}

/**
 * Start the unit of `spec`, whose folder is `dir`, for the ticket `key` over `deps`. The state is written first, so that the board never finds a unit with no record. A `systemd-run` that was given up on may still have started it, so the
 * unit itself is asked. THROWS {@link RefusalError} when systemd does not start it.
 * @param dependencies the machine and the streams the command uses
 * @param key the ticket's key
 * @param startable the process to launch, its folder and its spec
 */
export async function launch(dependencies: ProcessDependencies, key: string, startable: Startable): Promise<void> {
  const { dir: directory, spec } = startable;
  const { env, machine } = dependencies;
  const begun = machine.now();
  const state: ProcessState = { status: "starting", begun, at: begun, failures: 0, detail: "" };
  writeState(directory, state);
  const launched = await attemptAsync(() => machine.launch(unitArguments(processUnit(key, spec.name), startable, { now: begun, env })));
  if (launched.ok || (await isLive(dependencies, processUnit(key, spec.name)))) return;
  const why = `systemd did not start it (${messageOf(launched.error)})`;
  writeState(directory, { ...state, status: "stopped", at: machine.now(), detail: why });
  throw new RefusalError(why);
}

/**
 * The `systemd-run` arguments that start `unit` at `now` for the process `spec` in `dir`, with the variables `env` has. `Restart=no`, because the supervisor holds the tries. It has no `PartOf` and is not in the runs' slice: it outlives herdr and the run, and
 * the board counts it as a service outside the runs. A variable is passed by name, so no value is on a command line. The one exception is the session bus (HEY-294), switched off with its
 * value unless the caller passed its own: a unit inherits no pane's environment, so its browser would leave it. PURE.
 * @param unit the unit's name
 * @param startable the process, its folder and its spec
 * @param options the time and the environment the arguments are read at
 */
export function unitArguments(unit: string, startable: Startable, options: UnitArgumentsOptions): string[] {
  const { dir: directory, spec } = startable;
  const { now, env } = options;
  const seconds = Math.ceil((spec.deadline - now + BACKSTOP_MS) / MS_PER_SECOND);
  const properties = ["Restart=no", `RuntimeMaxSec=${seconds}`, "KillMode=control-group", "TimeoutStopSec=20", "CollectMode=inactive-or-failed", "OOMPolicy=continue", "OOMScoreAdjust=500"];
  const names = [...new Set([...PASSED_ENV.filter((name) => env[name] !== undefined), ...spec.env])];
  const bus = spec.env.includes(SESSION_BUS_ENV) ? [] : [`--setenv=${SESSION_BUS_ENV}=${NO_SESSION_BUS}`];
  return ["--quiet", `--unit=${unit}`, "--service-type=exec", ...properties.map((each) => `--property=${each}`), ...names.map((name) => `--setenv=${name}`), ...bus, "--", process.execPath, SUPERVISOR, directory];
}
