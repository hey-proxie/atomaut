import type { Socket } from "node:net";

import type { CommandDependencies } from "./index.types.ts";

/** What a command run by the test was started with, and the held leases at its start. */
export type Run = Readonly<{ argv: readonly string[]; env: NodeJS.ProcessEnv; held: number }>;

/** What differs from a board that answers, a `systemd-run` that works and a command that succeeds. `cgroup` is this process's own, and `systemctl` the user manager. */
export type Host = Readonly<{ served?: boolean; scopes?: boolean; env?: NodeJS.ProcessEnv; exit?: number; cgroup?: string; systemctl?: CommandDependencies["systemctl"]; folder?: string; git?: CommandDependencies["git"] }>;

/** What the command writes to and reads from, in one test. */
export type Seen = Readonly<{ out: string[]; err: string[]; ran: Run[]; path: string; held: () => number }>;

/** A board that takes connections and never answers: its socket `path`, and the connections still `open`. */
export type SilentBoard = Readonly<{ path: string; open: ReadonlySet<Socket> }>;
