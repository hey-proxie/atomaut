// @ts-check
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SshConnection } from "./connections.ts";

/** How a process ended: its exit code, null when a signal ended it, and the end of what it wrote to stderr. */
export type Exit = Readonly<{ code: number | null; stderr: string }>;

/** What this module runs. A test replaces each part. */
export type Runner = Readonly<{
  /** Run `argv` to its end, cut at `timeoutMs`. */
  run(argv: readonly string[], timeoutMs: number): Promise<Exit & Readonly<{ stdout: string }>>;
  /** Start `argv` and leave it running. */
  start(argv: readonly string[]): Readonly<{ exited: Promise<Exit>; stop(): void }>;
  /** A port on 127.0.0.1 that nothing listens on now. */
  freePort(): Promise<number>;
  /** A new Unix socket path in a directory only this user can enter, and what removes the directory. */
  privateSocket(): Readonly<{ path: string; remove(): void }>;
  /** Whether something accepts a connection at the Unix socket `path`. */
  listening(path: string): Promise<boolean>;
}>;

/**
 * What `ticket:remote-info` prints: the remote instance's port, its key, and its terminal address template or null.
 * The remote key stays in this process's memory: it is never on a command line, in a log line, or in an answer to the page.
 */
export type RemoteInfo = Readonly<{ port: number; key: string; terminal: string | null }>;

/** An open tunnel to a remote instance: what it answers as, the socket here that reaches it, and the port here that reaches its terminal. */
export type Link = RemoteInfo & Readonly<{ socket: string; terminalLocal: number | null }>;

/** A remote that cannot be reached now, and why, in words a person can act on. */
export class Unreachable extends Error {}

/**
 * The options every ssh call of this module gets. Both run with BatchMode and no TTY, so a password prompt fails rather than hangs.
 * With no connection sharing, agent or X11 forwarding, the person's ssh config cannot keep a forward alive past `stop`.
 */
const SSH_OPTIONS = ["-T", "-a", "-x", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ControlMaster=no", "-o", "ControlPath=none"];
const INFO_OPTIONS = [...SSH_OPTIONS, "-o", "ClearAllForwardings=yes"];
const TUNNEL_OPTIONS = ["-N", ...SSH_OPTIONS, "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3",
  "-o", "StreamLocalBindMask=0177"];
const INFO_MS = 30_000;
const INFO_BYTES = 64 * 1024;
const UP_MS = 15_000;
const PROBE_MS = 200;
const FIRST_RETRY_MS = 500;
const LAST_RETRY_MS = 5_000;
/** A request that finds the tunnel down starts a retry due within this long, and waits for it this long at most. */
const REACH_WAIT_MS = 3_000;
/**
 * How many restarts a tunnel gets before a request is answered through it again: the first reuses the kept info, the second reads it again (the
 * remote's port may have changed). After that a request that fails is answered without one, so a stopped instance is not restarted on every poll.
 */
const MOST_RESTARTS = 2;
const REASON_CHARS = 300;
const SOCKET_PATH_BYTES = 100;
const KEY_SHAPE = /^[0-9a-f]{48}$/;
const LOOPBACK_ORIGIN = /^(https?):\/\/(?:127\.0\.0\.1|localhost)(?::(\d{1,5}))?(?=[/?#]|$)/;
const WEB_ADDRESS = /^https?:\/\//i;

/**
 * The terminal address the page is given for a remote: one on the remote's loopback moved to `local`, the port here that the tunnel forwards
 * to it. One on the remote's loopback with no tunnel, or one that is not an http address, is null, so the page shows no link.
 * @param template the terminal address the remote gives
 * @param local the port here that the tunnel forwards the terminal to, or null when there is no tunnel
 */
export function localTerminal(template: string | null, local: number | null): string | null {
  if (template === null || !WEB_ADDRESS.test(template)) return null;
  if (!LOOPBACK_ORIGIN.test(template)) return template;
  if (local === null || terminalPort(template) === null) return null;
  return template.replace(LOOPBACK_ORIGIN, (_, scheme: string) => `${scheme}://127.0.0.1:${local}`);
}

/**
 * The remote port a terminal address serves on when it is on the remote's own loopback, and so needs a tunnel. Null otherwise.
 * @param template the terminal address, or null
 */
export function terminalPort(template: string | null): number | null {
  const match = template === null ? null : LOOPBACK_ORIGIN.exec(template);
  if (match === null) return null;
  const port = match[2] !== undefined ? Number(match[2]) : match[1] === "https" ? 443 : 80;
  return port >= 1 && port <= 65535 ? port : null;
}

type Options = Readonly<{
  runner?: Runner;
  log?: (line: string) => void;
  /** Run `fn` after `ms`, and return what cancels it. */
  schedule?: (fn: () => void, ms: number) => () => void;
  /** The time now, in ms, against which a scheduled retry is due. */
  now?: () => number;
  upMs?: number;
}>;

type Tunnel = ReturnType<Runner["start"]>;

type State =
  | { kind: "idle" }
  | { kind: "connecting"; pending: Promise<Link> }
  | { kind: "up"; link: Link; tunnel: Tunnel }
  | { kind: "down"; reason: string; due: number; cancel: () => void };

type OpenOptions = Readonly<{ runner: Runner; upMs: number; live: Set<Tunnel>; closing: () => boolean; kept: RemoteInfo | undefined }>;

/** What every remote's tunnel shares: how processes are run and time is kept, the log, the tunnels still running, and whether `close` has run (the service is closing). */
type Shared = Readonly<{
  runner: Runner;
  log: (line: string) => void;
  schedule: (fn: () => void, ms: number) => () => void;
  now: () => number;
  upMs: number;
  /** Every tunnel started and not yet ended, opening or open, so `close` stops one still opening too. */
  live: Set<Tunnel>;
  closing: () => boolean;
}>;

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
  let closed = false;
  return { closing: () => closed, markClosed: () => { closed = true; } };
}

type CloseFlag = ReturnType<typeof closingFlag>;

type Remote = ReturnType<typeof createRemote>;

function sharedFor(options: Options, live: Set<Tunnel>, closing: () => boolean): Shared {
  return {
    runner: options.runner ?? processRunner(),
    log: options.log ?? ((line: string) => process.stderr.write(`${line}\n`)),
    schedule: options.schedule ?? scheduleTimer,
    now: options.now ?? Date.now,
    upMs: options.upMs ?? UP_MS,
    live,
    closing,
  };
}

function scheduleTimer(fn: () => void, ms: number): () => void {
  const timer = setTimeout(fn, ms);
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
  if (found === undefined) throw new Unreachable(`no ssh connection ${name}`);
  if (flag.closing()) throw new Unreachable("the service is closing");
  return found;
}

function closeAll(byName: Map<string, Remote>, live: Set<Tunnel>, flag: CloseFlag): void {
  flag.markClosed();
  for (const tunnel of live) tunnel.stop();
  for (const each of byName.values()) each.halt();
}

/**
 * The tunnel to `connection`: opened the first time it is reached, opened again when it drops or a request finds it dead, until `close`.
 * ssh's keepalive takes up to 45 seconds to end a tunnel whose link is gone, and every request in that time would fail, so a request that finds its tunnel dead restarts it at once.
 * Each open after the first reuses the info the last good tunnel read, so it is one ssh handshake, not a node start on the remote; the info is read again after `forget` (the remote refused the key), when an open with the kept info fails, and on a second restart with no answer between.
 * A third restart gets none until a request is answered through the tunnel again, and a request that finds the tunnel down waits up to 3 seconds for a retry due within that time, rather than be answered the old reason during a reconnect that takes under one.
 * Connecting before the old tunnel is halted keeps its exit from marking the remote down.
 * @param connection the ssh connection the tunnel is to
 * @param shared what every remote's tunnel shares
 */
function createRemote(connection: SshConnection, shared: Shared) {
  const { runner, log, schedule, now, upMs, live, closing } = shared;
  const { name } = connection;
  let state: State = { kind: "idle" };
  let failures = 0;
  let kept: RemoteInfo | undefined;
  let unanswered = 0;

  function down(reason: string): void {
    failures += 1;
    const delay = Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** (failures - 1));
    if (failures === 1) log(`ticket:ui: cannot reach ${name} over SSH: ${reason}. Trying again, up to every ${LAST_RETRY_MS / 1000} seconds`);
    const retry = () => { if (!closing() && state.kind === "down") void connect().catch(() => {}); };
    state = { kind: "down", reason, due: now() + delay, cancel: schedule(retry, delay) };
  }

  function opened(link: Link, tunnel: Tunnel): Link {
    if (closing()) throw stopAsClosing(tunnel);
    failures = 0;
    kept = { port: link.port, key: link.key, terminal: link.terminal };
    state = { kind: "up", link, tunnel };
    log(`ticket:ui: ${name} is reached over SSH`);
    void tunnel.exited.then((exit) => {
      if (closing() || state.kind !== "up" || state.link !== link) return;
      down(`the tunnel dropped: ${redact(exit.stderr) || `ssh exited ${exit.code}`}`);
    });
    return link;
  }

  function reach(): Promise<Link> {
    if (state.kind === "up") return Promise.resolve(state.link);
    if (state.kind === "connecting") return state.pending;
    if (state.kind === "down") {
      if (state.due - now() > REACH_WAIT_MS) return Promise.reject(new Unreachable(state.reason));
      const { reason } = state;
      state.cancel();
      return within(schedule, connect(), reason);
    }
    return connect();
  }

  function connect(): Promise<Link> {
    const pending = open(connection, { runner, upMs, live, closing, kept }).then(({ link, tunnel }) => opened(link, tunnel), (err: unknown) => {
      const reason = err instanceof Unreachable ? err.message : redact(String((err as Error)?.message ?? err));
      kept = undefined;
      if (!closing()) down(reason);
      throw new Unreachable(reason);
    });
    state = { kind: "connecting", pending };
    return pending;
  }

  return {
    reach,
    restart(socket: string): Promise<Link> {
      const was = state;
      if (was.kind === "connecting") return was.pending;
      if (was.kind === "up" && was.link.socket !== socket) return Promise.resolve(was.link);
      if (unanswered >= MOST_RESTARTS) return reach();
      unanswered += 1;
      if (unanswered > 1) kept = undefined;
      log(`ticket:ui: a request to ${name} over SSH failed on its tunnel: opening it again`);
      const reopened = connect();
      halt(was);
      return reopened;
    },
    answered: (socket: string): void => { if (state.kind === "up" && state.link.socket === socket) unanswered = 0; },
    forget(): void {
      kept = undefined;
      halt(state);
      if (state.kind !== "connecting") state = { kind: "idle" };
    },
    halt: (): void => halt(state),
  };
}

/**
 * `text` with anything shaped like a key or a token cut out, kept to one short line.
 * A reason that came from the remote is cut of anything shaped like a key before it is shown. It cuts 32 or more hex digits (a board key), or a run of 32 or more with a digit in it (a token), and never a word such as ssh's `channel_setup_fwd_listener_tcpip`.
 * @param text the text to cut
 */
export function redact(text: string): string {
  const line = text.split("\n").map((part) => part.trim()).filter((part) => part !== "").at(-1) ?? "";
  return line.replace(/[0-9a-fA-F]{32,}|(?=[A-Za-z_-]*[0-9])[0-9A-Za-z_-]{32,}/g, "[redacted]").slice(0, REASON_CHARS);
}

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
async function open(connection: SshConnection, { runner, upMs, live, closing, kept }: OpenOptions): Promise<{ link: Link; tunnel: Tunnel }> {
  const info = kept ?? await readInfo(connection, runner);
  const terminal = await terminalForward(runner, info.terminal);
  const socket = runner.privateSocket();
  const tunnel = runner.start(tunnelArgv(connection, socket.path, info.port, terminal));
  live.add(tunnel);
  const ended = watchExit(tunnel, live, () => socket.remove());
  if (closing()) tunnel.stop();
  return awaitListening({ runner, socketPath: socket.path, info, terminalLocal: terminal === null ? null : terminal.local, tunnel, ended, upMs });
}

async function terminalForward(runner: Runner, terminal: string | null): Promise<Readonly<{ local: number; remote: number }> | null> {
  const remote = terminalPort(terminal);
  return remote === null ? null : { local: await runner.freePort(), remote };
}

function watchExit(tunnel: Tunnel, live: Set<Tunnel>, removeSocket: () => void): { exit: Exit | null } {
  const ended: { exit: Exit | null } = { exit: null };
  void tunnel.exited.then((exit) => {
    ended.exit = exit;
    live.delete(tunnel);
    removeSocket();
  });
  return ended;
}

type Awaiting = Readonly<{ runner: Runner; socketPath: string; info: RemoteInfo; terminalLocal: number | null; tunnel: Tunnel; ended: { exit: Exit | null }; upMs: number }>;

async function awaitListening(awaiting: Awaiting): Promise<{ link: Link; tunnel: Tunnel }> {
  for (const deadline = Date.now() + awaiting.upMs; ; await new Promise((done) => setTimeout(done, PROBE_MS))) {
    if (await listeningNow(awaiting, deadline)) return { link: { ...awaiting.info, socket: awaiting.socketPath, terminalLocal: awaiting.terminalLocal }, tunnel: awaiting.tunnel };
  }
}

async function listeningNow(awaiting: Awaiting, deadline: number): Promise<boolean> {
  const listening = await awaiting.runner.listening(awaiting.socketPath);
  if (awaiting.ended.exit !== null) throw new Unreachable(redact(awaiting.ended.exit.stderr) || `ssh exited ${awaiting.ended.exit.code}`);
  if (listening) return true;
  if (Date.now() > deadline) {
    awaiting.tunnel.stop();
    throw new Unreachable(`the tunnel did not open within ${Math.round(awaiting.upMs / 1000)} seconds`);
  }
  return false;
}

/**
 * Read `connection`'s port, key and terminal over ssh. THROWS `Unreachable` with why it cannot.
 * @param connection the ssh connection to read
 * @param runner the runner that runs ssh
 */
async function readInfo(connection: SshConnection, runner: Runner): Promise<RemoteInfo> {
  const read = await runner.run(infoArgv(connection), INFO_MS);
  if (read.code !== 0) throw new Unreachable(infoFailure(read));
  return parseRemoteInfo(read.stdout);
}

/**
 * The argv that reads the remote instance's port, key and terminal. The key comes back on stdout, never goes out on argv.
 * @param connection the ssh connection to read
 */
export function infoArgv(connection: SshConnection): string[] {
  return ["ssh", ...INFO_OPTIONS, "--", connection.ssh, `${connection.agentOrg} ticket:remote-info`];
}

/**
 * What `ticket:remote-info` printed, read from its last line, so a login message a shell prints first is passed over. A terminal that is not
 * an http address is dropped. THROWS a reason that never quotes the output, which holds the key.
 * @param stdout what the remote's `ticket:remote-info` printed
 */
export function parseRemoteInfo(stdout: string): RemoteInfo {
  const value = jsonOfLastLine(stdout);
  const { port, key, terminal } = (value ?? {}) as Record<string, unknown>;
  if (!Number.isInteger(port) || (port as number) < 1 || (port as number) > 65535) throw new Unreachable("atomaut ticket:remote-info there gave no port");
  if (typeof key !== "string" || !KEY_SHAPE.test(key)) throw new Unreachable("atomaut ticket:remote-info there gave no board key");
  return { port: port as number, key, terminal: typeof terminal === "string" && WEB_ADDRESS.test(terminal) ? terminal : null };
}

function jsonOfLastLine(stdout: string): unknown {
  try {
    return JSON.parse(stdout.trim().split("\n").at(-1) ?? "");
  } catch {
    throw new Unreachable("atomaut ticket:remote-info there printed something that is not JSON: is that machine's atomaut older than this one?");
  }
}

/**
 * Why reading the remote's info failed, from how `ssh` ended.
 * @param exit how the ssh process ended
 */
function infoFailure(exit: Exit): string {
  if (exit.code === null) return "ssh did not answer in time";
  if (exit.code === 127) return "atomaut is not on the PATH of a non-interactive shell there: set agentOrg in the connection to its full path";
  const said = redact(exit.stderr);
  return said === "" ? `ssh exited ${exit.code}` : said;
}

/**
 * The argv of the tunnel: `socket` here to the remote instance, and `terminal`'s local port to its terminal service when it has one.
 * @param connection the ssh connection the tunnel goes through
 * @param socket the path of the Unix socket here that forwards to the instance
 * @param remote the port the instance serves on
 * @param terminal the local and remote ports of the terminal service, or null when it has none
 */
export function tunnelArgv(connection: SshConnection, socket: string, remote: number, terminal: Readonly<{ local: number; remote: number }> | null): string[] {
  const forwards = [`${socket}:127.0.0.1:${remote}`, ...(terminal === null ? [] : [`127.0.0.1:${terminal.local}:127.0.0.1:${terminal.remote}`])];
  return ["ssh", ...TUNNEL_OPTIONS, ...forwards.flatMap((forward) => ["-L", forward]), "--", connection.ssh];
}

/** End what `state` holds: stop its tunnel when it is up, and cancel its retry when it is down. */
function halt(state: State): void {
  if (state.kind === "up") state.tunnel.stop();
  if (state.kind === "down") state.cancel();
}

/** Stop `tunnel`, opened as the service closed, and the reason to give for it. */
function stopAsClosing(tunnel: Tunnel): Unreachable {
  tunnel.stop();
  return new Unreachable("the service is closing");
}

/**
 * `pending`, or the old `reason` once `REACH_WAIT_MS` has passed without it: a request waits for a reconnect that is close, not for a slow one.
 * @param schedule runs a function after a delay, and returns what cancels it
 * @param pending the reconnect a request waits for
 * @param reason the reason to give when the wait runs out
 */
function within(schedule: Shared["schedule"], pending: Promise<Link>, reason: string): Promise<Link> {
  return new Promise((done, fail) => {
    const cancel = schedule(() => fail(new Unreachable(reason)), REACH_WAIT_MS);
    pending.then((link) => { cancel(); done(link); }, (err: unknown) => { cancel(); fail(err); });
  });
}

export type Remotes = ReturnType<typeof createRemotes>;

/**
 * The runner that runs real processes. The forward is a socket in a directory only this user can enter, not a port: a port picked free can be taken by another process before ssh binds it, and that process would be sent the key.
 * The directory is made with mode 700 and ssh's StreamLocalBindMask sets the socket's own mode, and a socket's path is cut at 104 bytes on macOS, so a long TMPDIR gives way to /tmp.
 * A process that ignores the kill, or one whose child holds the pipes open, still ends the wait.
 */
export function processRunner(): Runner {
  return { run: runToEnd, start: startDetached, freePort: freePortOnLoopback, privateSocket: newPrivateSocket, listening: listeningAt };
}

const STDERR_TAIL_CHARS = 4096;

function runToEnd(argv: readonly string[], timeoutMs: number): Promise<Exit & Readonly<{ stdout: string }>> {
  return new Promise((done) => watchRun(launch(argv), timeoutMs, done));
}

function launch(argv: readonly string[]) {
  return spawn(argv[0], argv.slice(1), { stdio: ["ignore", "pipe", "pipe"] });
}

type Child = ReturnType<typeof launch>;

function watchRun(child: Child, timeoutMs: number, done: (exit: Exit & Readonly<{ stdout: string }>) => void): void {
  let stdout = "";
  let stderr = "";
  const finish = (exit: Exit & { stdout: string }) => { clearTimeout(timer); done(exit); };
  child.stdout.on("data", (chunk: Buffer) => { if (stdout.length < INFO_BYTES) stdout += chunk.toString("utf8"); });
  child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-STDERR_TAIL_CHARS); });
  const timer = setTimeout(() => { child.kill("SIGKILL"); done({ code: null, stdout: "", stderr }); }, timeoutMs);
  child.on("error", (err) => finish({ code: 127, stdout: "", stderr: err.message }));
  child.on("close", (code) => finish({ code, stdout, stderr }));
}

function startDetached(argv: readonly string[]): Readonly<{ exited: Promise<Exit>; stop(): void }> {
  const child = launch(argv);
  child.stdout.resume();
  return { exited: exitOf(child), stop: () => { child.kill("SIGTERM"); } };
}

function exitOf(child: Child): Promise<Exit> {
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-STDERR_TAIL_CHARS); });
  return new Promise<Exit>((done) => {
    child.on("error", (err) => done({ code: 127, stderr: err.message }));
    child.on("close", (code) => done({ code, stderr }));
  });
}

function freePortOnLoopback(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });
}

function newPrivateSocket() {
  const base = join(tmpdir(), "agent-org-tunnel-XXXXXX", "board.sock").length <= SOCKET_PATH_BYTES ? tmpdir() : "/tmp";
  const dir = mkdtempSync(join(base, "agent-org-tunnel-"));
  return { path: join(dir, "board.sock"), remove: () => rmSync(dir, { recursive: true, force: true }) };
}

function listeningAt(path: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ path });
    socket.on("connect", () => { socket.destroy(); done(true); });
    socket.on("error", () => done(false));
  });
}
