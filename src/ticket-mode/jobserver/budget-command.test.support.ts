/** The dependencies of `atomaut budget` over a made-up desk on a real socket, on a host a test describes. */
import { createServer, type Socket } from "node:net";

import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import type { Host, Run, Seen, SilentBoard } from "./budget-command.test.support.types.ts";
import { connectJobserver } from "./client.ts";
import { closedAfter, madeUpDesk, socketPath, UNIT_A } from "./desk.test.support.ts";
import type { CommandDependencies } from "./index.types.ts";
import type { ShareSeams } from "./index.types.ts";
import { serveJobserver } from "./socket.ts";

export const GB = 1024 ** 3;

/** The command's dependencies over a made-up desk on a real socket, on the host `over` describes. */
export async function command(over: Host = {}) {
  const path = socketPath();
  const made = madeUpDesk();
  if (over.served !== false) await serveOn(path, made);
  const said = { out: [] as string[], err: [] as string[], ran: [] as Run[] };
  return { ...made, ...said, path, deps: dependenciesOf(over, { ...said, path, held: () => made.desk.leases().length }) };
}

/** Serve the desk of `made` on `path` until the test ends. */
export async function serveOn(path: string, made: ReturnType<typeof madeUpDesk>): Promise<void> {
  const server = await serveJobserver(path, made.desk);
  closedAfter(() => server.close());
}

/** The dependencies of the command on the `host`, with its `environment`, whether it makes `scopes`, the `exit` its command ends with, its own `cgroup` and the user manager's `systemctl`, writing to `seen`. */
function dependenciesOf(host: Host, seen: Seen): CommandDependencies {
  const out = (line: string): void => {
    seen.out.push(line);
  };
  return { ...seamsOf(seen), ...machineOf(host, seen), ...checkoutOf(host), out, pid: 1, now: () => 77 };
}

/** Where the command of `host` runs: the `folder` outside git, unless a `git` is given. */
const checkoutOf = ({ folder = "/work", git = async () => { throw new Error("fatal: not a git repository"); } }: Host): Pick<CommandDependencies, "cwd" | "git"> => ({ cwd: () => folder, git });

/** The machine part of the dependencies of the command on `host`: its `environment`, `scopes`, `exit`, `cgroup`, `systemctl` and what it runs, which is noted in `seen`. */
function machineOf({ env: environment = {}, scopes = true, exit = 0, cgroup, systemctl = async () => "" }: Host, seen: Seen): Pick<CommandDependencies, "env" | "canScope" | "cgroup" | "systemctl" | "run"> {
  return { env: { [RUN_UNIT_ENV]: UNIT_A, ...environment }, canScope: async () => scopes, cgroup: () => cgroup ?? null, systemctl, run: runOf(seen, exit) };
}

/** A command that ends with `exit`, noted in `seen` with what it was started with. */
function runOf(seen: Seen, exit: number): CommandDependencies["run"] {
  return async (argv, environment) => {
    seen.ran.push({ argv, env: environment, held: seen.held() });
    return exit;
  };
}

/** How the command of one test comes by a share: the board on the path of `seen`, or an estimate of 4 jobs and 3 GB, pausing not at all. */
function seamsOf(seen: Seen): ShareSeams {
  return {
    err: (line) => {
      seen.err.push(line);
    },
    connect: () => connectJobserver(seen.path),
    local: async () => ({ jobs: 4, memoryBytes: 3 * GB, state: "calm", reason: "this machine" }),
    pause: async () => {},
  };
}

/** A board that takes each connection and never answers, until the test ends: its `path`, and the connections still `open`. */
export async function silentBoard(): Promise<SilentBoard> {
  const path = socketPath();
  const open = new Set<Socket>();
  const server = createServer((socket) => void open.add(socket.on("close", () => open.delete(socket)).resume()));
  await new Promise<void>((done) => server.listen(path, done));
  closedAfter(() => {
    for (const socket of open) socket.destroy();
    server.close();
  });
  return { path, open };
}
