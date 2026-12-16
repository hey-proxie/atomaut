// @ts-check
/** A fake host for capping a run (HEY-141): a process tree in `/proc`, and a `busctl` that moves its processes as the manager does */
import type { ScopeSeams } from "./scope.ts";

export const HERDR_CGROUP = "/user.slice/app.slice/agent-org-herdr.service";
const SLICE_CGROUP = "/user.slice/agent.slice/agent-org.slice/agent-org-runs.slice";

export type FakeProcess = { cgroup: string; score: number; children: number[] };

type Refusing = Readonly<{ total?: number; refuse?: (args: readonly string[]) => string | undefined }>;

/** A process of a pane that is still in herdr's cgroup, at the score every process of a user unit has, with these `children`. */
export const inHerdr = (...children: number[]): FakeProcess => ({ cgroup: HERDR_CGROUP, score: 200, children });

/** A host of `processes`, with `total` bytes of memory, whose `busctl` refuses a call when `refuse` gives a reason. */
export function fakeHost(processes: Record<number, FakeProcess>, { total = 100_000, refuse }: Refusing = {}) {
  const calls: (readonly string[])[] = [];
  const busctl = async (args: readonly string[]) => {
    calls.push(args);
    const why = refuse?.(args);
    if (why !== undefined) throw new Error(why);
    move(processes, args);
  };
  const seams: ScopeSeams = { busctl, ...procOf(processes), totalMemory: () => total, wait: async () => {} };
  return { seams, calls, processes };
}

/** Move the process of `processes` that the call `args` names into the scope it names. */
function move(processes: Record<number, FakeProcess>, args: readonly string[]): void {
  const start = args.indexOf("StartTransientUnit");
  const scope = args[start === -1 ? args.indexOf("AttachProcessesToUnit") + 2 : start + 2]!;
  const pid = start === -1 ? args.at(-1)! : args[args.indexOf("PIDs") + 3]!;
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
const pidIn = (path: string): string => /^\/proc\/(\d+)\//.exec(path)![1]!;

/** The text of the `/proc` file at `path` for `process`: its cgroup, its children or else its score. PURE. */
function fileOf(process: FakeProcess, path: string): string {
  if (path.endsWith("/cgroup")) return `0::${process.cgroup}\n`;
  return path.endsWith("/children") ? process.children.join(" ") : `${process.score}\n`;
}
