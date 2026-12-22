// @ts-check
/** The machine `atomaut budget` acts on (HEY-143): its jobserver's socket, its own figures, `systemd-run` and its processes. */
import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { constants } from "node:os";
import { attempt } from "../../lib/attempt.ts";
import { hostSettingsOf } from "../worktree-command.ts";
import type { ShareSeams } from "./budget-share.ts";
import type { UnitControl } from "./command-cap.ts";
import { liveShareSeams } from "./share-seams.ts";

const PROBE_MS = 10_000;
const SIGNAL_EXIT_BASE = 128;
const NOT_STARTED_EXIT = 127;
const FORWARDED = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** What the command reads and does on the machine. */
export type CommandDeps = ShareSeams & UnitControl & Readonly<{
  env: NodeJS.ProcessEnv;
  out: (line: string) => void;
  /** Whether a command can be started in a scope of its own, with these `systemd-run` property arguments. */
  canScope: (properties: readonly string[]) => Promise<boolean>;
  /** The path of this process's own cgroup, or null when it cannot be read. */
  cgroup: () => string | null;
  /** Run `argv` with `env`, and answer how it ended. */
  run: (argv: readonly string[], env: NodeJS.ProcessEnv) => Promise<number>;
  pid: number;
  now: () => number;
}>;

/** This machine's jobserver, figures, `systemd-run` and processes, for a caller with `env`. */
export function liveDeps(env: NodeJS.ProcessEnv = process.env): CommandDeps {
  return {
    env, pid: process.pid, now: Date.now,
    out: (line) => void process.stdout.write(`${line}\n`),
    ...liveShareSeams(env, () => hostSettingsOf(env).stateDir),
    canScope,
    cgroup: ownCgroup,
    systemctl: userManager,
    run: runCommand,
  };
}

/** Whether `systemd-run` starts a scope here with `properties`. */
const canScope = (properties: readonly string[]): Promise<boolean> => new Promise((done) => {
  execFile("systemd-run", ["--user", "--scope", "--quiet", "--slice-inherit", ...properties, "--", "true"], { timeout: PROBE_MS }, (err) => done(err === null));
});

/** The path of this process's own cgroup, or null. */
function ownCgroup(): string | null {
  const read = attempt(() => readFileSync("/proc/self/cgroup", "utf8"));
  return read.ok ? (/^0::(.*)$/m.exec(read.value)?.[1] ?? null) : null;
}

/** The user manager's `systemctl` with `args`; answers its stdout, and rejects with the first line it said. */
const userManager = (args: readonly string[]): Promise<string> => new Promise((done, failed) => {
  execFile("systemctl", ["--user", ...args], { timeout: PROBE_MS }, (err, stdout, stderr) => {
    if (err === null) done(stdout);
    else failed(new Error(stderr.trim().split("\n")[0] || err.message));
  });
});

/** Run `argv` on this process's terminal with `env`, forwarding the signals that would end this process; 128 + n for one ended by signal n. */
function runCommand(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  const [file = "", ...args] = argv;
  return new Promise((done) => {
    const child = spawn(file, args, { stdio: "inherit", env });
    const ended = endingWith(done, forwardSignals((signal) => child.kill(signal)));
    child.on("error", (err) => ended(notStarted(file, err)));
    child.on("close", (code, signal) => ended(exitCodeOf(code, signal)));
  });
}

/** What ends a run: `stop` forwarding signals, then hand its exit code to `done`. */
const endingWith = (done: (code: number) => void, stop: () => void) => (code: number): void => {
  stop();
  done(code);
};

/** A child's exit `code`, or 128 + n for one ended by the `signal` n. PURE. */
const exitCodeOf = (code: number | null, signal: NodeJS.Signals | null): number => code ?? SIGNAL_EXIT_BASE + (signal === null ? 0 : constants.signals[signal]);

/** Hand `forward` each signal that would end this process, until the answer is called. */
function forwardSignals(forward: (signal: NodeJS.Signals) => void): () => void {
  for (const signal of FORWARDED) process.on(signal, forward);
  return () => {
    for (const signal of FORWARDED) process.off(signal, forward);
  };
}

/** Say that `file` did not start, for what `err` says. */
function notStarted(file: string, err: Error): number {
  process.stderr.write(`budget: ${file} did not start: ${err.message}\n`);
  return NOT_STARTED_EXIT;
}
