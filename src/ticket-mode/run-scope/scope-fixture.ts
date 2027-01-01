// @ts-check
/** A fake host for a run's scope (HEY-141): a process tree in `/proc`, and a `busctl` that moves its processes as the manager does */
import { dirname } from "node:path";

import { present } from "../../lib/present.ts";
import type { ScopeSeams } from "./scope.types.ts";
import type { FakeManager, FakeProcess, MadeGroups, Refusing } from "./scope-fixture.types.ts";

export const HERDR_CGROUP = "/user.slice/app.slice/atomaut-herdr.service";
const SLICE_CGROUP = "/user.slice/agent.slice/agent-org.slice/agent-org-runs.slice";

/** A process of a pane that is still in herdr's cgroup, at the score every process of a user unit has, with these `children`. */
export const inHerdr = (...children: number[]): FakeProcess => ({ cgroup: HERDR_CGROUP, score: 200, children });

/** A host of `processes`, with a keeper for a bare scope when `hasKeepers`, whose `busctl` refuses a call when `refuse` gives a reason, and which has every unit loaded unless `isLoaded` says otherwise. It makes no control group unless `hasGroups` asks for that, and then keeps in `files` what is written to each, refusing a write that `refuseWrite` gives a reason against. */
export function fakeHost(processes: Record<number, FakeProcess>, { refuse, isLoaded = async () => true, hasGroups = false, refuseWrite, hasKeepers = false }: Refusing = {}) {
  const calls: (readonly string[])[] = [];
  const weights = new Map<string, string>();
  const busctl = fakeBusctl({ calls, weights, processes, refuse });
  const made: MadeGroups = { processes, files: new Map(), groups: [], weights, refuseWrite };
  const [keepers, ended]: number[][] = [[], []];
  const keeper = hasKeepers ? { startKeeper: keeperIn(processes, keepers, ended) } : {};
  const seams: ScopeSeams = { busctl, isLoaded, ...procOf(processes), ...keeper, wait: async () => {} };
  return { seams: hasGroups ? withGroups(seams, made) : seams, calls, processes, files: made.files, groups: made.groups, weights, keepers, ended };
}

/** A `busctl` that keeps each call in `calls`, refuses one `refuse` gives a reason against, and moves the `processes` as the manager does, keeping in `weights` what a scope is started with. */
const fakeBusctl = ({ calls, weights, processes, refuse }: FakeManager) => async (commandArguments: readonly string[]) => {
  calls.push(commandArguments);
  const why = refuse?.(commandArguments);
  if (why !== undefined) throw new Error(why);
  weigh(weights, commandArguments);
  move(processes, commandArguments);
};

/** Starts a made-up keeper among `processes`, and keeps in `keepers` the pid of each started and in `ended` of each ended. */
const keeperIn = (processes: Record<number, FakeProcess>, keepers: number[], ended: number[]) => async () => {
  const pid = 9000 + keepers.length;
  keepers.push(pid);
  Object.assign(processes, { [pid]: inHerdr() });
  return { pid, end: () => { ended.push(pid); Reflect.deleteProperty(processes, pid); } };
};

/** Keep in `weights` the CPU weight a call of `commandArguments` starts a scope with, by the scope's cgroup. */
function weigh(weights: Map<string, string>, commandArguments: readonly string[]): void {
  const at = commandArguments.indexOf("CPUWeight");
  if (at !== -1) weights.set(`${SLICE_CGROUP}/${commandArguments[commandArguments.indexOf("fail") - 1]}`, commandArguments[at + 2]);
}

const CGROUP_ROOT = "/sys/fs/cgroup";

/** `seams` with a made-up cgroup file system over the `processes` of `tree`: a group's `cgroup.procs` lists and takes them, and a scope that holds one of its own hands down no controller, as the kernel has it. */
function withGroups(seams: ScopeSeams, tree: MadeGroups): ScopeSeams {
  return {
    ...seams,
    makeGroup: async (path) => void tree.groups.push(path.slice(CGROUP_ROOT.length)),
    read: (path) => (path.startsWith(CGROUP_ROOT) ? groupFile(tree, path.slice(CGROUP_ROOT.length)) : seams.read(path)),
    write: (path, text) => (path.startsWith(CGROUP_ROOT) ? writeGroup(tree, path.slice(CGROUP_ROOT.length), text) : seams.write(path, text)),
  };
}

/** The text of the cgroup file `path` of a tree of `processes` and `weights`: a scope's weight, or else the processes of its group. PURE. */
const groupFile = ({ processes, weights }: MadeGroups, path: string): string => (path.endsWith("/cpu.weight") ? `${weights.get(dirname(path)) ?? "100"}\n` : pidsAt(processes, dirname(path)));

/** The `cgroup.procs` text of `group` among `processes`. PURE. */
const pidsAt = (processes: Record<number, FakeProcess>, group: string): string => Object.entries(processes).filter(([, made]) => made.cgroup === group).map(([pid]) => `${pid}\n`).join("");

/** Write `text` to the cgroup file `path` of the tree of `processes`, `files` and `refuseWrite`. THROWS for a refused write, and for a controller asked of a group that holds processes. */
function writeGroup({ processes, files, refuseWrite }: MadeGroups, path: string, text: string): void {
  const why = refuseWrite?.(path);
  if (why !== undefined) throw new Error(why);
  if (path.endsWith("/cgroup.procs")) return void (processAt(processes, text).cgroup = dirname(path));
  if (path.endsWith("/cgroup.subtree_control") && pidsAt(processes, dirname(path)) !== "") throw new Error("EBUSY");
  files.set(path, text);
}

/** Move the process of `processes` that the call `commandArguments` names into the scope it names. */
function move(processes: Record<number, FakeProcess>, commandArguments: readonly string[]): void {
  if (commandArguments.includes("SetUnitProperties") || commandArguments.includes("KillUnit")) return;
  const start = commandArguments.indexOf("StartTransientUnit");
  const attach = commandArguments.indexOf("AttachProcessesToUnit");
  const scope = start === -1 ? `${commandArguments[attach + 2]}${commandArguments[attach + 3]}` : commandArguments[start + 2];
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
