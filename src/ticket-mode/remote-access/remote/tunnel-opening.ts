// @ts-check
/** Opening one tunnel: read the remote's info, start ssh, and wait until the socket here listens. */
import type { SshConnection } from "../connections.types.ts";
import type { Action,OpenedTunnel, Runner, TerminalForward, Tunnel } from "../remote.types.ts";
import { UnreachableError } from "../remote-info-parsing.ts";
import { terminalPort } from "../terminal-address.ts";
import { redact } from "./reason-redaction.ts";
import { readInfo, tunnelArgv } from "./ssh-commands.ts";
import type { Awaiting,OpenOptions, TunnelEnd } from "./tunnel-opening.types.ts";

const PROBE_MS = 200;

/**
 * Read `connection`'s info, or use `kept`, the info of its last good tunnel, then open its tunnel and wait for the socket to listen. `live` holds
 * every tunnel still running, and `closing` tells whether `close` has run.
 * The terminal's forward is a port, because the browser opens it. Listening is read before the exit, so a listener that answered from a tunnel that has since ended is not taken as open.
 * @param connection the ssh connection whose tunnel is opened
 * @param options the runner, the time the tunnel has to open, the tunnels still running, whether the service is closing, and the kept info
 * @param options.runner the runner that runs ssh and checks the socket
 * @param options.upMs how long the tunnel has to open, in ms
 * @param options.live the tunnels still running
 * @param options.closing tells whether the service is closing
 * @param options.kept the info of the last good tunnel, or undefined
 */
export async function open(connection: SshConnection, { runner, upMs, live, closing, kept }: OpenOptions): Promise<OpenedTunnel> {
  const info = kept ?? await readInfo(connection, runner);
  const terminal = await terminalForward(runner, info.terminal);
  const socket = runner.privateSocket();
  const tunnel = runner.start(tunnelArgv(connection, { socket: socket.path, remote: info.port, terminal }));
  live.add(tunnel);
  const ended = watchExit(tunnel, live, () => socket.remove());
  if (closing()) tunnel.stop();
  return awaitListening({ runner, socketPath: socket.path, info, terminalLocal: terminal === null ? null : terminal.local, tunnel, ended, upMs });
}

async function terminalForward(runner: Runner, terminal: string | null): Promise<TerminalForward | null> {
  const remote = terminalPort(terminal);
  return remote === null ? null : { local: await runner.freePort(), remote };
}

function watchExit(tunnel: Tunnel, live: Set<Tunnel>, removeSocket: Action): TunnelEnd {
  const ended: TunnelEnd = { exit: null };
  void tunnel.exited.then((exit) => {
    ended.exit = exit;
    live.delete(tunnel);
    removeSocket();
  });
  return ended;
}

async function awaitListening(awaiting: Awaiting): Promise<OpenedTunnel> {
  for (const deadline = Date.now() + awaiting.upMs; ; await new Promise((done) => setTimeout(done, PROBE_MS))) {
    if (await isListeningNow(awaiting, deadline)) return { link: { ...awaiting.info, socket: awaiting.socketPath, terminalLocal: awaiting.terminalLocal }, tunnel: awaiting.tunnel };
  }
}

async function isListeningNow(awaiting: Awaiting, deadline: number): Promise<boolean> {
  const listening = await awaiting.runner.listening(awaiting.socketPath);
  if (awaiting.ended.exit !== null) throw new UnreachableError(redact(awaiting.ended.exit.stderr) || `ssh exited ${awaiting.ended.exit.code}`);
  if (listening) return true;
  if (Date.now() > deadline) {
    awaiting.tunnel.stop();
    throw new UnreachableError(`the tunnel did not open within ${Math.round(awaiting.upMs / 1000)} seconds`);
  }
  return false;
}
