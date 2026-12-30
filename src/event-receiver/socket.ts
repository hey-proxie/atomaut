/**
 * The receiver's socket: the one systemd hands it or its own on loopback, and how it is drained and closed.
 */

import type { Server } from "node:http";

import type { ListenTarget, ServeOptions, StopHeartbeat } from "../event-receiver.types.ts";

/** The receiver listens on loopback only, with no flag to change it: the tunnel is what reaches it. */
export const LOOPBACK = "127.0.0.1";

/** The descriptor systemd hands a socket on: the first after stdin, stdout and stderr (`sd_listen_fds`). */
const HANDED_FD = 3;

/** Makes `server` listen on the socket the process was handed, else on {@link LOOPBACK} and `port` itself. `environment` and `pid` say whether one was handed; a test gives its own. */
export async function listenWhereTold(server: Server, { port, env: environment = process.env, pid = process.pid }: ServeOptions): Promise<void> {
  const handed = handedSocket(environment, pid);
  await listening(server, handed === null ? { port, host: LOOPBACK } : { fd: handed });
  if (handed !== null) refuseForeignSocket(server.address(), port);
}

/**
 * The descriptor of a socket this process was handed, or null when it has to listen itself (macOS, or a start by hand). `LISTEN_PID` names whom the descriptors are for: another pid's are not ours.
 * @param environment the environment a socket is handed in, as `LISTEN_PID` and `LISTEN_FDS` set it
 * @param pid this process
 * @throws {Error} when more than one socket is handed, since which of them is the receiver's is not said
 */
export function handedSocket(environment: NodeJS.ProcessEnv, pid: number): number | null {
  if (environment.LISTEN_PID !== String(pid) || environment.LISTEN_FDS === undefined || environment.LISTEN_FDS === "0") return null;
  if (environment.LISTEN_FDS !== "1") throw new Error(`LISTEN_FDS is ${environment.LISTEN_FDS}, and the receiver takes exactly one socket`);
  return HANDED_FD;
}

/**
 * "Loopback only" holds whoever opened the socket: a handed one on another address or port is refused.
 * @param address where the handed socket listens
 * @param port the port `--port` declares
 * @throws {Error} naming both addresses
 */
export function refuseForeignSocket(address: ReturnType<Server["address"]>, port: number): void {
  if (typeof address === "object" && address?.address === LOOPBACK && address.port === port) return;
  const held = typeof address === "object" && address !== null ? `${address.address}:${address.port}` : String(address);
  throw new Error(`the handed socket listens on ${held}, not ${LOOPBACK}:${port}: refusing it`);
}

function listening(server: Server, at: ListenTarget): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(at, resolve);
  });
}

export function boundPort(server: Server, port: number): number {
  const address = server.address();
  return typeof address === "object" && address !== null ? address.port : port;
}

/** As {@link drainServer} of `server` and `stopBeating`, but what is still open is cut off. */
export function stopServer(server: Server, stopBeating: StopHeartbeat): Promise<void> {
  const closed = drainServer(server, stopBeating);
  server.closeAllConnections();
  return closed;
}

/** Stops `server` accepting and its heartbeat (`stopBeating`), and resolves once every accepted connection is answered and closed: each answer says `connection: close`. */
export function drainServer(server: Server, stopBeating: StopHeartbeat): Promise<void> {
  return new Promise<void>((resolve) => {
    stopBeating();
    server.close(() => resolve());
  });
}
