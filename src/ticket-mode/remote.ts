// @ts-check
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SshConnection } from "./connections.ts";
import { terminalPort } from "./terminal-address.ts";
import { parseRemoteInfo, Unreachable, type RemoteInfo } from "./remote-info-parsing.ts";

export { localTerminal, terminalPort } from "./terminal-address.ts";
export { parseRemoteInfo, Unreachable, type RemoteInfo } from "./remote-info-parsing.ts";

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

/** An open tunnel to a remote instance: what it answers as, the socket here that reaches it, and the port here that reaches its terminal. */
export type Link = RemoteInfo & Readonly<{ socket: string; terminalLocal: number | null }>;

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

type DownState = Extract<State, { kind: "down" }>;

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
function createRemote(connection: SshConnection, shared: Shared): RemoteTunnel {
  return new RemoteTunnel(connection, shared);
}

/** One remote's tunnel, with the state the methods below move between: see `createRemote` for what each step is for. */
class RemoteTunnel {
  private state: State = { kind: "idle" };
  private failures = 0;
  private kept: RemoteInfo | undefined = undefined;
  private unanswered = 0;
  private readonly connection: SshConnection;
  private readonly shared: Shared;

  constructor(connection: SshConnection, shared: Shared) {
    this.connection = connection;
    this.shared = shared;
  }

  restart(socket: string): Promise<Link> {
    const was = this.state;
    if (was.kind === "connecting") return was.pending;
    if (was.kind === "up" && was.link.socket !== socket) return Promise.resolve(was.link);
    if (this.unanswered >= MOST_RESTARTS) return this.reach();
    this.countRestart();
    this.shared.log(`ticket:ui: a request to ${this.connection.name} over SSH failed on its tunnel: opening it again`);
    const reopened = this.connectTunnel();
    halt(was);
    return reopened;
  }

  reach(): Promise<Link> {
    const { state } = this;
    if (state.kind === "up") return Promise.resolve(state.link);
    if (state.kind === "connecting") return state.pending;
    if (state.kind === "down") return this.reachDown(state);
    return this.connectTunnel();
  }

  answered(socket: string): void {
    if (this.state.kind === "up" && this.state.link.socket === socket) this.unanswered = 0;
  }

  forget(): void {
    this.kept = undefined;
    this.halt();
    if (this.state.kind !== "connecting") this.state = { kind: "idle" };
  }

  halt(): void {
    halt(this.state);
  }

  private down(reason: string): void {
    this.failures += 1;
    const delay = Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** (this.failures - 1));
    if (this.failures === 1) this.shared.log(`ticket:ui: cannot reach ${this.connection.name} over SSH: ${reason}. Trying again, up to every ${LAST_RETRY_MS / 1000} seconds`);
    const retry = () => { if (!this.shared.closing() && this.state.kind === "down") void this.connectTunnel().catch(() => {}); };
    this.state = { kind: "down", reason, due: this.shared.now() + delay, cancel: this.shared.schedule(retry, delay) };
  }

  private opened(link: Link, tunnel: Tunnel): Link {
    if (this.shared.closing()) throw stopAsClosing(tunnel);
    this.failures = 0;
    this.kept = { port: link.port, key: link.key, terminal: link.terminal };
    this.state = { kind: "up", link, tunnel };
    this.shared.log(`ticket:ui: ${this.connection.name} is reached over SSH`);
    this.watchDrop(link, tunnel);
    return link;
  }

  private watchDrop(link: Link, tunnel: Tunnel): void {
    void tunnel.exited.then((exit) => {
      if (this.shared.closing() || this.state.kind !== "up" || this.state.link !== link) return;
      this.down(`the tunnel dropped: ${redact(exit.stderr) || `ssh exited ${exit.code}`}`);
    });
  }

  private reachDown(waiting: DownState): Promise<Link> {
    if (waiting.due - this.shared.now() > REACH_WAIT_MS) return Promise.reject(new Unreachable(waiting.reason));
    waiting.cancel();
    return within(this.shared.schedule, this.connectTunnel(), waiting.reason);
  }

  private connectTunnel(): Promise<Link> {
    const { runner, upMs, live, closing } = this.shared;
    const pending = open(this.connection, { runner, upMs, live, closing, kept: this.kept })
      .then(({ link, tunnel }) => this.opened(link, tunnel), (err: unknown) => this.failedOpening(err));
    this.state = { kind: "connecting", pending };
    return pending;
  }

  private failedOpening(err: unknown): never {
    const reason = err instanceof Unreachable ? err.message : redact(String((err as Error)?.message ?? err));
    this.kept = undefined;
    if (!this.shared.closing()) this.down(reason);
    throw new Unreachable(reason);
  }

  private countRestart(): void {
    this.unanswered += 1;
    if (this.unanswered > 1) this.kept = undefined;
  }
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
 * `text` with anything shaped like a key or a token cut out, kept to one short line.
 * A reason that came from the remote is cut of anything shaped like a key before it is shown. It cuts 32 or more hex digits (a board key), or a run of 32 or more with a digit in it (a token), and never a word such as ssh's `channel_setup_fwd_listener_tcpip`.
 * @param text the text to cut
 */
export function redact(text: string): string {
  const line = text.split("\n").map((part) => part.trim()).filter((part) => part !== "").at(-1) ?? "";
  return line.replace(/[0-9a-fA-F]{32,}|(?=[A-Za-z_-]*[0-9])[0-9A-Za-z_-]{32,}/g, "[redacted]").slice(0, REASON_CHARS);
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
