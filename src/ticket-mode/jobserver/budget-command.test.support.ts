/** The dependencies of `atomaut budget` over a made-up desk on a real socket, on a host a test describes. */
import { createServer, type Socket } from "node:net";
import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import type { CommandDeps } from "./budget-host.ts";
import type { ShareSeams } from "./budget-share.ts";
import { connectJobserver } from "./client.ts";
import { closedAfter, madeUpDesk, socketPath, UNIT_A } from "./desk.test.support.ts";
import { serveJobserver } from "./socket.ts";

export const GB = 1024 ** 3;

export type Run = Readonly<{ argv: readonly string[]; env: NodeJS.ProcessEnv; held: number }>;

/** What differs from a board that answers, a `systemd-run` that works and a command that succeeds. `cgroup` is this process's own, and `systemctl` the user manager. */
export type Host = Readonly<{ served?: boolean; scopes?: boolean; env?: NodeJS.ProcessEnv; exit?: number; cgroup?: string; systemctl?: CommandDeps["systemctl"] }>;

/** The command's dependencies over a made-up desk on a real socket, on the host `over` describes. */
export async function command(over: Host = {}) {
  const path = socketPath();
  const made = madeUpDesk();
  if (over.served !== false) await serveOn(path, made);
  const said = { out: [] as string[], err: [] as string[], ran: [] as Run[] };
  return { ...made, ...said, path, deps: depsOf(over, { ...said, path, held: () => made.desk.leases().length }) };
}

/** Serve the desk of `made` on `path` until the test ends. */
export async function serveOn(path: string, made: ReturnType<typeof madeUpDesk>): Promise<void> {
  const server = await serveJobserver(path, made.desk);
  closedAfter(() => server.close());
}

/** What the command writes to and reads from, in one test. */
type Seen = Readonly<{ out: string[]; err: string[]; ran: Run[]; path: string; held: () => number }>;

/** The dependencies of the command on a host with `env`, whether it makes `scopes`, the `exit` its command ends with, its own `cgroup` and the user manager's `systemctl`, writing to `seen`. */
function depsOf({ env = {}, scopes = true, exit = 0, cgroup, systemctl = async () => "" }: Host, seen: Seen): CommandDeps {
  return {
    ...seamsOf(seen),
    env: { [RUN_UNIT_ENV]: UNIT_A, ...env },
    out: (line) => seen.out.push(line),
    canScope: async () => scopes,
    cgroup: () => cgroup ?? null,
    systemctl,
    run: runOf(seen, exit),
    ...{ pid: 1, now: () => 77 },
  };
}

/** A command that ends with `exit`, noted in `seen` with what it was started with. */
function runOf(seen: Seen, exit: number): CommandDeps["run"] {
  return async (argv, env) => {
    seen.ran.push({ argv, env, held: seen.held() });
    return exit;
  };
}

/** How the command of one test comes by a share: the board on the path of `seen`, or an estimate of 4 jobs and 3 GB, pausing not at all. */
function seamsOf(seen: Seen): ShareSeams {
  return {
    err: (line) => seen.err.push(line),
    connect: () => connectJobserver(seen.path),
    local: async () => ({ jobs: 4, memoryBytes: 3 * GB, state: "calm", reason: "this machine" }),
    pause: async () => {},
  };
}

/** A board that takes each connection and never answers, until the test ends: its `path`, and the connections still `open`. */
export async function silentBoard(): Promise<Readonly<{ path: string; open: ReadonlySet<Socket> }>> {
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
