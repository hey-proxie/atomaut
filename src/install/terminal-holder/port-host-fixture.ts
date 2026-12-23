/**
 * A stand-in `PortHost` over a table of processes: nothing on this machine is read or signalled.
 * @module
 */
import type { Listener, PortHost, ProcessFacts } from "./holder.ts";

export const UNIT_ENV = { PORT: "7318", HERDR_SOCKET: "/h/sessions/tickets/herdr.sock", HERDR_PLUGIN_STATE_DIR: "/h/state-tickets", HERDR_PLUGIN_CONFIG_DIR: "/h/config-tickets" };
export const UID = 501;
export const LAUNCHER = 100;
export const SERVER = 101;

/** A process of the old copy: this user's, outside the unit, with the unit's environment, and `over` in place of what a test changes. */
export const oldCopy = (over: Partial<ProcessFacts> = {}): ProcessFacts => ({ uid: UID, ppid: 1, startTime: "1", cgroup: "/user.slice/session.scope", environment: UNIT_ENV, folder: "/old/release", ...over });

/** The launcher and the server it started, which listens. */
export const launcherAndServer = (): [number, ProcessFacts][] => [[LAUNCHER, oldCopy()], [SERVER, oldCopy({ ppid: LAUNCHER })]];

type Options = Readonly<{ processes?: [number, ProcessFacts][]; listeners?: readonly Listener[] | null; ignoresTerm?: readonly number[] }>;

/**
 * The host, with the signals it was sent and the lines it said.
 * @param options the machine it stands in for
 * @param options.processes the table of processes
 * @param options.listeners who listens on the port
 * @param options.ignoresTerm the pids that outlive SIGTERM; every other signalled process is gone
 */
export function fakePortHost(options: Options = {}) {
  const { processes = launcherAndServer(), listeners = [{ uid: UID, pid: SERVER }], ignoresTerm = [] } = options;
  const [table, signals, said, ports] = [new Map(processes), [] as string[], [] as string[], [] as number[]];
  const host: PortHost = {
    listeners: (port) => { ports.push(port); return listeners; },
    process: (pid) => table.get(pid) ?? null,
    signal: (pid, signal) => { signals.push(`${signal} ${pid}`); deliver({ table, ignoresTerm }, pid, signal); },
    pause: () => undefined,
    say: (line) => { said.push(line); },
  };
  return { host, table, signals, said, ports };
}

/** Removes `pid` from the `table` of `processes`, unless `signal` is a SIGTERM it ignores. */
function deliver(processes: Readonly<{ table: Map<number, ProcessFacts>; ignoresTerm: readonly number[] }>, pid: number, signal: "SIGTERM" | "SIGKILL"): void {
  if (signal === "SIGKILL" || !processes.ignoresTerm.includes(pid)) processes.table.delete(pid);
}
