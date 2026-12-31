// @ts-check
import { mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo, connect,createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { SshConnection } from "./connections.types.ts";
import type { Action, Link, Options, Runner,Shared, Tunnel } from "./remote.types.ts";
import { createRemote } from "./remote/remote-tunnel.ts";
import type { Remote } from "./remote/remote-tunnel.types.ts";
import { UnreachableError } from "./remote-info-parsing.ts";
import { runToEnd, startDetached } from "./remote-process-runs.ts";
export { parseRemoteInfo, UnreachableError } from "./remote-info-parsing.ts";
export { localTerminal, terminalPort } from "./terminal-address.ts";

const UP_MS = 15_000;
const SOCKET_PATH_BYTES = 100;

/**
 * The tunnels to `connections`, each opened the first time it is reached and held open until `close`.
 * @param connections the ssh connections, each with a tunnel
 * @param options the runner, log, timers and clock the tunnels use, each defaulted when not given
 */
export function createRemotes(connections: readonly SshConnection[], options: Options = {}) {
  const live = new Set<Tunnel>();
  const flag = closingFlag();
  const shared = sharedFor(options, live, flag.closing);
  const byName = new Map(connections.map((connection) => [connection.name, createRemote(connection, shared)]));
  return remotesFrom(byName, live, flag);
}

function closingFlag() {
  let isClosed = false;
  return {
    closing: () => isClosed,
    markClosed: () => {
      isClosed = true;
    },
  };
}

type CloseFlag = ReturnType<typeof closingFlag>;

function sharedFor(options: Options, live: Set<Tunnel>, closingCheck: Shared["closing"]): Shared {
  return {
    runner: options.runner ?? processRunner(),
    log: options.log ?? ((line: string) => process.stderr.write(`${line}\n`)),
    schedule: options.schedule ?? scheduleTimer,
    now: options.now ?? Date.now,
    upMs: options.upMs ?? UP_MS,
    live,
    closing: closingCheck,
  };
}

function scheduleTimer(function_: Action, ms: number): Action {
  const timer = setTimeout(function_, ms);
  timer.unref();
  return () => clearTimeout(timer);
}

function remotesFrom(byName: Map<string, Remote>, live: Set<Tunnel>, flag: CloseFlag) {
  return {
    has: (name: string): boolean => byName.has(name),
    reach: async (name: string): Promise<Link> => remoteNamed(byName, flag, name).reach(),
    restart: async (name: string, socket: string): Promise<Link> => remoteNamed(byName, flag, name).restart(socket),
    answered: (name: string, socket: string): void => byName.get(name)?.answered(socket),
    forget: (name: string): void => byName.get(name)?.forget(),
    close: (): void => closeAll(byName, live, flag),
  };
}

function remoteNamed(byName: Map<string, Remote>, flag: CloseFlag, name: string): Remote {
  const found = byName.get(name);
  if (found === undefined) throw new UnreachableError(`no ssh connection ${name}`);
  if (flag.closing()) throw new UnreachableError("the service is closing");
  return found;
}

function closeAll(byName: Map<string, Remote>, live: Set<Tunnel>, flag: CloseFlag): void {
  flag.markClosed();
  for (const tunnel of live) tunnel.stop();
  for (const each of byName.values()) each.halt();
}

export type Remotes = ReturnType<typeof createRemotes>;

/**
 * The runner that runs real processes. The forward is a socket in a directory only this user can enter, not a port: a port picked free can be taken by another process before ssh binds it, and that process would be sent the key.
 * The directory is made with mode 700 and ssh's StreamLocalBindMask sets the socket's own mode, and a socket's path is cut at 104 bytes on macOS, so a long TMPDIR gives way to /tmp.
 * A process that ignores the kill, or one whose child holds the pipes open, still ends the wait.
 */
export function processRunner(): Runner {
  return { run: runToEnd, start: startDetached, freePort: freePortOnLoopback, privateSocket: newPrivateSocket, listening: isListeningAt };
}

function freePortOnLoopback(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
}

function newPrivateSocket() {
  const base = join(tmpdir(), "agent-org-tunnel-XXXXXX", "board.sock").length <= SOCKET_PATH_BYTES ? tmpdir() : "/tmp";
  const directory = mkdtempSync(join(base, "agent-org-tunnel-"));
  return { path: join(directory, "board.sock"), remove: () => rmSync(directory, { recursive: true, force: true }) };
}

function isListeningAt(path: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ path });
    socket.on("connect", () => { socket.destroy(); done(true); });
    socket.on("error", () => done(false));
  });
}
