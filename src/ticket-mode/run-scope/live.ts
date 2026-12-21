// @ts-check
/** The machine's own reads and calls for a run's scope (HEY-141): `busctl` and `/proc` */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import type { ScopeSeams, SliceScope } from "./scope.ts";

/** The longest one `busctl` call is waited for. */
const BUSCTL_MS = 10_000;

/** The cgroup file system's root, where a scope's `cgroup.procs` lists its processes. */
const CGROUP_ROOT = "/sys/fs/cgroup";

/** `busctl` with `args`, run without holding the loop; rejects with the first line it said. */
const busctl = (args: readonly string[]): Promise<void> => new Promise((done, failed) => {
  execFile("busctl", [...args], { timeout: BUSCTL_MS }, (err, _stdout, stderr) => {
    if (err === null) done();
    else failed(new Error(stderr.trim().split("\n")[0] || err.message));
  });
});

/** The user manager's own text for every `agent-org-run-*` scope: its name and cgroup, one block each. Rejects with the first line it said. */
const showScopes = (): Promise<string> => new Promise((done, failed) => {
  execFile("systemctl", ["--user", "show", "--property=Id,ControlGroup", "agent-org-run-*.scope"], { timeout: BUSCTL_MS }, (err, stdout, stderr) => {
    if (err === null) done(stdout);
    else failed(new Error(stderr.trim().split("\n")[0] || err.message));
  });
});

/** How many processes the cgroup `path` (as the manager names it) holds; 0 for one that cannot be read. */
const processesIn = (path: string): number => {
  try {
    return readFileSync(`${CGROUP_ROOT}${path}/cgroup.procs`, "utf8").split("\n").filter(Boolean).length;
  } catch {
    return 0;
  }
};

export function liveScopeSeams(): ScopeSeams {
  return { busctl, read: (path) => readFileSync(path, "utf8"), list: (path) => readdirSync(path), write: (path, text) => writeFileSync(path, text), wait: (ms) => wait(ms), scopes: async () => scopesOf(await showScopes()) };
}

/** The run scopes that the manager's `shown` text lists, with the processes each holds. PURE but for the cgroup files it reads. */
export function scopesOf(shown: string): SliceScope[] {
  return shown.split("\n\n").flatMap((block) => {
    const name = /^Id=(.+)$/m.exec(block)?.[1];
    const group = /^ControlGroup=(.*)$/m.exec(block)?.[1];
    return name === undefined || group === undefined ? [] : [{ name, processes: processesIn(group) }];
  });
}
