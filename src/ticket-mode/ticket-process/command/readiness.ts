// @ts-check
/** The wait for a started process to answer on what it declares, and what is said of how it is. */
import type { ProcessDependencies, Startable } from "../command.types.ts";
import { lastLines } from "../output-log.ts";
import { isLiveStatus, processUnit,readState } from "../record.ts";
import type { ProcessSpec, ProcessState } from "../record.types.ts";
import { REFUSED_EXIT } from "./refusal.ts";

const READY_MS = 60_000;
const READY_LOOK_MS = 500;
/** How long a command with nothing to ask it must have run to be called started. */
const SETTLED_MS = 1000;
const FAILED_LOG_LINES = 20;

/**
 * Wait until the process `spec` in `dir`, of the ticket `key`, answers on what it declares, say over `deps` how it is, and answer the exit code: it is an error only when it failed.
 * @param dependencies the machine and the streams the command uses
 * @param key the ticket's key
 * @param startable the process, its folder and its spec
 */
export async function untilReady(dependencies: ProcessDependencies, key: string, startable: Startable): Promise<number> {
  const { dir: directory, spec } = startable;
  const isReady = await doesBecomeReady(dependencies, directory, spec);
  const state = readState(directory);
  if (state === null || !isLiveStatus(state.status)) return notRunning(dependencies, { dir: directory, spec }, state);
  const how = isReady ? "is running" : `is not ready yet (${state.status}); it was left running`;
  dependencies.out(`${spec.name} ${how}, until ${new Date(spec.deadline).toISOString()}\nunit ${processUnit(key, spec.name)}\nlog: atomaut process log ${spec.name}  (${directory})`);
  return 0;
}

/**
 * Look at the process `spec` in `dir`, over `deps`, until it answers, has ended or {@link READY_MS} have passed; answers whether it answers.
 * @param dependencies the machine and the streams the command uses
 * @param directory the folder of the process
 */
async function doesBecomeReady(dependencies: ProcessDependencies, directory: string, spec: ProcessSpec): Promise<boolean> {
  const until = dependencies.machine.now() + READY_MS;
  while (dependencies.machine.now() < until && isLiveStatus(readState(directory)?.status ?? "stopped")) {
    await dependencies.machine.wait(READY_LOOK_MS);
    if (await doesAnswer(dependencies, directory, spec)) return true;
  }
  return false;
}

/**
 * Say through `err` that the process `spec` in `dir` ended as `state` says, with the end of its output, and answer the exit code.
 * @param dependencies the machine and the streams the command uses
 * @param startable the process, its folder and its spec
 * @param state the state the process ended in, or null when it cannot be read
 */
function notRunning(dependencies: ProcessDependencies, startable: Startable, state: ProcessState | null): number {
  const { err } = dependencies;
  const { dir: directory, spec } = startable;
  const how = state === null ? "its state cannot be read" : [state.status, state.detail].filter(Boolean).join(": ");
  err([`process: ${spec.name} is not running (${how})`, ...lastLines(directory, FAILED_LOG_LINES)].join("\n"));
  return state?.status === "ended" ? 0 : REFUSED_EXIT;
}

/**
 * Whether the process in `dir` runs and answers `machine` on every port and the health address of `spec`; one that declares neither is asked only to have run a moment.
 * @param directory the folder of the process
 */
async function doesAnswer({ machine }: ProcessDependencies, directory: string, spec: ProcessSpec): Promise<boolean> {
  const state = readState(directory);
  if (state?.status !== "running") return false;
  if (spec.ports.length === 0 && spec.health === null) return machine.now() - state.at >= SETTLED_MS;
  const open = await Promise.all(spec.ports.map((port) => machine.accepts(port)));
  return open.every(Boolean) && (spec.health === null || machine.isHealthy(spec.health));
}
