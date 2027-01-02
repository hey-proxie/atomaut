/** What the tests of the ticket processes share (HEY-261): a machine in memory, and records written as the command writes them */
import { present } from "../../lib/present.ts";
import type { ProcessMachine } from "./machine.types.ts";
import type { OnLaunch, RecordedOptions } from "./process.types.ts";
import { processDirectory, ticketFilesDirectory, writeSpec, writeState } from "./record.ts";
import type { ProcessSpec, ProcessState } from "./record.types.ts";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
/** The time the fakes begin at. */
export const START = 1_797_900_000_000;

/** A caller's values of what the `gh` wrapper routes by (HEY-711), each one text that appears nowhere else. */
export const GH_ROUTING = { GH_CONFIG_DIR: "/home/me/workers/gh", ATOMAUT_GH_ROLE: "a-role-of-its-own", HERDR_WORKSPACE_ID: "w-of-its-own", HERDR_SOCKET_PATH: "/run/herdr/own.sock" };

/** A spec of the process `web`, with what a test changes in `over`. */
export const specWith = (over: Partial<ProcessSpec> = {}): ProcessSpec =>
  ({ name: "web", command: ["node", "server.mjs"], dir: "/w", ports: [8080], health: null, env: [], limit: "6h", startedAt: START, deadline: START + 6 * HOUR, ...over });

/** A state of a process that runs, with what a test changes in `over`. */
export const stateWith = (over: Partial<ProcessState> = {}): ProcessState => ({ status: "running", begun: START, at: START, failures: 0, detail: "", ...over });

/** Write the record of the process `spec` in `state` for the ticket `key` under `stateDirectory`, and answer its folder. */
export function recorded(stateDirectory: string, key: string, { spec = specWith(), state = stateWith() }: RecordedOptions = {}): string {
  const directory = processDirectory(ticketFilesDirectory(stateDirectory, key), spec.name);
  writeSpec(directory, spec);
  writeState(directory, state);
  return directory;
}

/** A machine in memory whose units, ports and clock a test sets, with what it changes in `over`. `launched` holds what `systemd-run` was given, and `stopped` each unit that was stopped. A launch makes its unit live and then does `onLaunch`. */
export function fakeMachine(over: Partial<ProcessMachine> = {}, onLaunch: OnLaunch = () => {}) {
  const clock = { now: START };
  const units = fakeUnits(onLaunch);
  const machine: ProcessMachine = {
    ...units.seams, lock: fakeLock(), portProblem: async () => null, accepts: async () => true, isHealthy: async () => true, callerUnit: () => "agent-org-run-HEY_1",
    wait: async (ms) => { clock.now += ms; },
    now: () => clock.now,
    ...over,
  };
  return { machine, clock, live: units.live, launched: units.launched, stopped: units.stopped };
}

/** The lock files of the machine in memory. */
function fakeLock(): ProcessMachine["lock"] {
  const held = new Set<string>();
  return (path) => {
    if (held.has(path)) return { holder: 1 };
    held.add(path);
    return { release: () => void held.delete(path) };
  };
}

/** The units of the machine in memory, each launch followed by `onLaunch`. */
function fakeUnits(onLaunch: OnLaunch) {
  const live = new Set<string>();
  const launched: (readonly string[])[] = [];
  const stopped: string[] = [];
  const stop = async (unit: string): Promise<void> => { stopped.push(unit); live.delete(unit); };
  const launch = async (commandArguments: readonly string[]): Promise<void> => {
    launched.push(commandArguments);
    live.add(present(commandArguments.find((argument) => argument.startsWith("--unit=")), "the unit argument of the launch").slice("--unit=".length));
    onLaunch(present(commandArguments.at(-1), "the last argument of the launch"));
  };
  return { live, launched, stopped, seams: { liveUnits: async () => [...live], stop, launch } };
}
