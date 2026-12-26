import type { RemoteInfo } from "./remote-info-parsing.types.ts";
import type { Exit, RunResult } from "./remote-process-runs.types.ts";

/** What this module runs. A test replaces each part. */
export type Runner = Readonly<{
  /** Run `argv` to its end, cut at `timeoutMs`. */
  run(argv: readonly string[], timeoutMs: number): Promise<RunResult>;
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

/** Options of the remote tunnels: the runner, the log, the timers, the clock and the time a tunnel has to open. */
export type Options = Readonly<{
  runner?: Runner;
  log?: (line: string) => void;
  /** Run `fn` after `ms`, and return what cancels it. */
  schedule?: Schedule;
  /** The time now, in ms, against which a scheduled retry is due. */
  now?: () => number;
  upMs?: number;
}>;

/** A thing done with no argument and no result. */
export type Action = () => void;

/** Runs a function after a delay, and returns what cancels it. */
export type Schedule = (function_: () => void, ms: number) => Action;

/** A started tunnel: how it ends, and how to stop it. */
export type Tunnel = ReturnType<Runner["start"]>;

/** Where one remote's tunnel is: not yet opened, opening, open, or down until a retry. */
export type State =
  | { kind: "idle" }
  | { kind: "connecting"; pending: Promise<Link> }
  | { kind: "up"; link: Link; tunnel: Tunnel }
  | { kind: "down"; reason: string; due: number; cancel: Action };

/** A remote whose tunnel is down, waiting for its retry. */
export type DownState = Extract<State, { kind: "down" }>;

/** What opening one tunnel is given: the runner, the time it has to open, the tunnels still running, whether the service is closing, and the kept info. */
export type OpenOptions = Readonly<{ runner: Runner; upMs: number; live: Set<Tunnel>; closing: () => boolean; kept: RemoteInfo | undefined }>;

/** What every remote's tunnel shares: how processes are run and time is kept, the log, the tunnels still running, and whether `close` has run (the service is closing). */
export type Shared = Readonly<{
  runner: Runner;
  log: (line: string) => void;
  schedule: Schedule;
  now: () => number;
  upMs: number;
  /** Every tunnel started and not yet ended, opening or open, so `close` stops one still opening too. */
  live: Set<Tunnel>;
  closing: () => boolean;
}>;

/** A tunnel that has opened: its link, and the tunnel itself. */
export type OpenedTunnel = Readonly<{ link: Link; tunnel: Tunnel }>;

/** The local and remote ports of a terminal service forward. */
export type TerminalForward = Readonly<{ local: number; remote: number }>;

/** The exit a tunnel ended with, or null while it is still running. */
export type TunnelEnd = { exit: Exit | null };

/** The sockets and ports a tunnel's ssh argv forwards. */
export type TunnelArgvOptions = Readonly<{ socket: string; remote: number; terminal: TerminalForward | null }>;

/** What `awaitListening` is given: the runner, the socket, the info read, the terminal's local port, the tunnel, how it ended and the time it has to open. */
export type Awaiting = Readonly<{ runner: Runner; socketPath: string; info: RemoteInfo; terminalLocal: number | null; tunnel: Tunnel; ended: TunnelEnd; upMs: number }>;

/** A tunnel the fake runner starts: its argv, whether it was stopped, and how to drop it. */
export type FakeTunnel = { argv: readonly string[]; stopped: boolean; drop: DropTunnel };

/** Ends a fake tunnel with the exit given, as ssh would. */
export type DropTunnel = (exit: Exit) => void;

/** A timer the test scheduled: what it runs, after how long, and whether it was cancelled. */
export type FakeTimer = { fn: Action; ms: number; cancelled: boolean };

/** Whether a fake tunnel is listening: a fixed answer, or one given on each check. */
export type UpAnswer = boolean | (() => boolean);

/** Finds the fake tunnel a test drops. */
export type TunnelLookup = () => FakeTunnel;

/** How a retry in a test is run: whether the tunnel it opens fails. */
export type RetryOptions = { failing: boolean };
