// @ts-check
/**
 * The jobserver's Unix socket at `<stateDirectory>/jobserver.sock`, mode 0600 (HEY-143), with the ops `budget`, `acquire`, `share`, `hold`, `stopped`, `release`, `heartbeat`, `park`, `resume` and `suite`.
 *
 * A SOCKET AND NOT THE HTTP API, because a run never holds the person's board key, and because a lease then ends when its holder's connection closes, as a token of `make`'s jobserver does.
 */
import { chmodSync, rmSync } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

import type { Desk } from "./desk.ts";
import type { JobserverSocket, Serving } from "./socket.types.ts";
import { serveConnection } from "./socket/connection.ts";
import { sandboxPids } from "./socket/sandbox-pid.ts";
import { Gate } from "./socket/settle-gate.ts";

/** The socket of the instance whose state is at `stateDirectory`. */
export const jobserverSocket = (stateDirectory: string): string => join(stateDirectory, "jobserver.sock");

/**
 * Serve `desk` on the socket at `path`, over one a stopped instance left there, telling `onError` of an error of the listening socket, such as a connection it cannot accept. REJECTS when it cannot listen there, or when
 * another jobserver answers on it. An `acquire` that arrives in the first `settleMs` of listening is answered once they pass. `onAsk` is told of each `acquire` just before the desk sizes it, and `hostPidOf` turns a sandboxed pid into the host's.
 */
export async function serveJobserver(path: string, desk: Desk, { onError = () => {}, settleMs = 0, onAsk, hostPidOf = sandboxPids() }: Serving = {}): Promise<JobserverSocket> {
  if (await isServed(path)) throw new Error(`a jobserver already answers on ${path}`);
  rmSync(path, { force: true });
  const open = new Set<Socket>();
  const gate = new Gate(settleMs);
  const server = createServer((socket) => serveConnection({ desk, gate, onAsk, hostPidOf }, tracked(socket, open)));
  await listening(server, path);
  gate.opensLater();
  server.on("error", onError);
  chmodSync(path, 0o600);
  return servedSocket(server, open, gate);
}

/** What closes the `listener` of a server, its `open` connections and what its `gate` keeps. */
function servedSocket(listener: Server, open: ReadonlySet<Socket>, gate: Gate): JobserverSocket {
  return { listener, close: () => {
    gate.drop();
    return closing(listener, open);
  } };
}

/** `socket`, kept among the `open` ones until it closes. */
function tracked(socket: Socket, open: Set<Socket>): Socket {
  open.add(socket);
  socket.on("close", () => open.delete(socket));
  return socket;
}

/** Whether something accepts a connection on `path`. */
const isServed = (path: string): Promise<boolean> => new Promise((done) => {
  const probe = createConnection(path);
  probe.once("connect", () => {
    probe.destroy();
    done(true);
  });
  probe.once("error", () => done(false));
});

const listening = (server: Server, path: string): Promise<void> => new Promise((done, failed) => {
  server.once("error", failed);
  server.listen(path, () => {
    server.off("error", failed);
    done();
  });
});

/** Stop `server` listening and end the connections still `open`. */
const closing = (server: Server, open: ReadonlySet<Socket>): Promise<void> => new Promise((done) => {
  server.close(() => done());
  for (const socket of open) socket.destroy();
});
