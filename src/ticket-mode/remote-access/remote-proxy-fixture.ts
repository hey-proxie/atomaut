/**
 * The connections, targets and forwards the remote proxy tests share: an ssh connection over a socket, a local and a lab connection, and the instances that answer or fail.
 */

import type { Connections } from "./connections.ts";
import type { Connection, SshConnection, Target } from "./connections.types.ts";
import { localTerminal, UnreachableError } from "./remote.ts";
import type { Forward } from "./remote-proxy.types.ts";

export const KEY = "b".repeat(48);
export const TERMINAL = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";

export const PERSONAL: SshConnection = { name: "personal", kind: "ssh", ssh: "agents", agentOrg: "agent-org" };

/** The target of an ssh connection whose tunnel is `socket`, and whose terminal is forwarded to `terminalLocal`. */
export const overSsh = (socket: string, terminalLocal: number | null = null): Target =>
  ({ key: KEY, host: "127.0.0.1:4747", address: { socket }, terminal: (template) => localTerminal(template, terminalLocal) });

export const LOCAL: Connection = { name: "local", kind: "local" };
export const LAB: Connection = { name: "lab", kind: "https", origin: "https://agents.example.ts.net", keyFile: "/k" };

/** Connections whose one, `connection`, always reaches `target`, or always fails with `reason`, counting each `forget` and `restart`. */
export function fixed(target: Target | string, connection: Connection = PERSONAL) {
  const counts = { forgot: 0, restarted: 0, answered: 0 };
  const connections = {
    get: (name: string) => (name === connection.name ? connection : undefined),
    reach: () => reachTarget(target),
    restart: async () => { counts.restarted += 1; return reachTarget(target); },
    answered: () => { counts.answered += 1; },
    forget: () => { counts.forgot += 1; },
    close: () => {},
  } as Connections;
  return { remotes: connections, counts };
}

async function reachTarget(target: Target | string): Promise<Target> {
  if (typeof target === "string") throw new UnreachableError(target);
  return target;
}

/** A forward that answers `body` with `status` until `down` is set, then fails as an instance that stopped. */
export function flaky(body: unknown, status = 200) {
  const state = { down: false };
  const forward: Forward = async () => {
    if (state.down) throw new Error("socket hang up");
    return { status, body: JSON.stringify(body) };
  };
  return { state, forward };
}

export const CANNOT_REACH_INSTANCE = "cannot reach personal's instance over SSH: socket hang up. Is atomaut ticket:serve running there?";
