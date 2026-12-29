// @ts-check
/** A fake host for a run's scope (HEY-141): a process tree in `/proc`, and a `busctl` that moves its processes as the manager does */
import { present } from "../../lib/present.ts";
import type { ScopeSeams } from "./scope.types.ts";
import type { FakeProcess, Refusing } from "./scope-fixture.types.ts";

export const HERDR_CGROUP = "/user.slice/app.slice/atomaut-herdr.service";
const SLICE_CGROUP = "/user.slice/agent.slice/agent-org.slice/agent-org-runs.slice";

/** A process of a pane that is still in herdr's cgroup, at the score every process of a user unit has, with these `children`. */
export const inHerdr = (...children: number[]): FakeProcess => ({ cgroup: HERDR_CGROUP, score: 200, children });

/** A host of `processes`, whose `busctl` refuses a call when `refuse` gives a reason, and which has every unit loaded unless `isLoaded` says otherwise. */
export function fakeHost(processes: Record<number, FakeProcess>, { refuse, isLoaded = async () => true }: Refusing = {}) {
  const calls: (readonly string[])[] = [];
  const busctl = async (commandArguments: readonly string[]) => {
    calls.push(commandArguments);
    const why = refuse?.(commandArguments);
    if (why !== undefined) throw new Error(why);
    move(processes, commandArguments);
  };
  const seams: ScopeSeams = { busctl, isLoaded, ...procOf(processes), wait: async () => {} };
  return { seams, calls, processes };
}

/** Move the process of `processes` that the call `commandArguments` names into the scope it names. */
function move(processes: Record<number, FakeProcess>, commandArguments: readonly string[]): void {
  if (commandArguments.includes("SetUnitProperties") || commandArguments.includes("KillUnit")) return;
  const start = commandArguments.indexOf("StartTransientUnit");
  const scope = commandArguments[(start === -1 ? commandArguments.indexOf("AttachProcessesToUnit") : start) + 2];
  const pid = start === -1 ? present(commandArguments.at(-1), "the last argument of the systemd call") : commandArguments[commandArguments.indexOf("PIDs") + 3];
  processAt(processes, pid).cgroup = `${SLICE_CGROUP}/${scope}`;
}

/** The process of `processes` that `pid` names. THROWS for one that is not there, as `/proc` does. */
function processAt(processes: Record<number, FakeProcess>, pid: string): FakeProcess {
  const found = processes[Number(pid)];
  if (found === undefined) throw new Error("ENOENT");
  return found;
}

/** The `/proc` that `processes` would show. */
function procOf(processes: Record<number, FakeProcess>): Pick<ScopeSeams, "read" | "list" | "write"> {
  const at = (path: string): FakeProcess => processAt(processes, pidIn(path));
  return {
    read: (path) => fileOf(at(path), path),
    list: (path) => (at(path), [pidIn(path)]),
    write: (path, text) => { at(path).score = Number(text); },
  };
}

/** The pid a `/proc` `path` is about. PURE. */
const pidIn = (path: string): string => present(/^\/proc\/(\d+)\//.exec(path), "the process id in the proc path")[1];

/** The text of the `/proc` file at `path` for `process`: its cgroup, its children or else its score. PURE. */
function fileOf(process: FakeProcess, path: string): string {
  if (path.endsWith("/cgroup")) return `0::${process.cgroup}\n`;
  return path.endsWith("/children") ? process.children.join(" ") : `${process.score}\n`;
}
