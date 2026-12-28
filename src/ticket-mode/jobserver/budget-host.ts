// @ts-check
/** The machine `atomaut budget` acts on (HEY-143): its jobserver's socket, its own figures, `systemd-run` and its processes. */
import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { constants } from "node:os";

import { attempt } from "../../lib/attempt.ts";
import { clearLeaseWait, recordLeaseWait } from "../../suite-slots/suite-slot-record.ts";
import { slotDirectory } from "../../suite-slots/suite-slots-program.ts";
import { unleasedHoldersIn } from "../../suite-slots/unleased-holders.ts";
import { hostSettingsOf } from "../worktree-command.ts";
import type { ExitCallback, SignalForward, StopForwarding } from "./budget-host.types.ts";
import { sliceOf } from "./command-cap.ts";
import { liveCheckoutReads } from "./command-key.ts";
import type { CommandDependencies, LeaseAnswered } from "./index.types.ts";
import { liveShareSeams } from "./share-seams.ts";

const PROBE_MS = 10_000;
const SIGNAL_EXIT_BASE = 128;
const NOT_STARTED_EXIT = 127;
const FORWARDED = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** This machine's jobserver, figures, `systemd-run` and processes, for a caller with `environment`. */
export function liveDependencies(environment: NodeJS.ProcessEnv = process.env): CommandDependencies {
  return {
    env: environment, pid: process.pid, now: Date.now,
    out: (line) => void process.stdout.write(`${line}\n`),
    ...liveShareSeams(environment, () => hostSettingsOf(environment).stateDir),
    canScope, leaseWait: () => namedLeaseWait(environment), unleasedHolders: () => unleasedHoldersIn(slotDirectory(environment), Date.now()),
    cgroup: ownCgroup, sliceMemoryEvents,
    ...liveCheckoutReads,
    systemctl: userManager,
    run: runCommand,
  };
}

/** Record in the suite-slot folder of `environment` that this process waits for a lease; the answer says the wait is over. */
async function namedLeaseWait(environment: NodeJS.ProcessEnv): Promise<LeaseAnswered> {
  const directory = slotDirectory(environment);
  await recordLeaseWait(directory, process.pid);
  return () => clearLeaseWait(directory, process.pid);
}

/** Whether `systemd-run` starts a scope here with `properties`. */
const canScope = (properties: readonly string[]): Promise<boolean> => new Promise((done) => {
  execFile("systemd-run", ["--user", "--scope", "--quiet", "--slice-inherit", ...properties, "--", "true"], { timeout: PROBE_MS }, (error) => done(error === null));
});

/** The path of this process's own cgroup, or null. */
function ownCgroup(): string | null {
  const read = attempt(() => readFileSync("/proc/self/cgroup", "utf8"));
  return read.ok ? (/^0::(.*)$/m.exec(read.value)?.[1] ?? null) : null;
}

/** The `memory.events` of the slice this process is in, which a scope made with `--slice-inherit` counts into, or null. */
function sliceMemoryEvents(): string | null {
  const slice = sliceOf(ownCgroup());
  if (slice === null) return null;
  const read = attempt(() => readFileSync(`/sys/fs/cgroup${slice}/memory.events`, "utf8"));
  return read.ok ? read.value : null;
}

/** The user manager's `systemctl` with `commandArguments`; answers its stdout, and rejects with the first line it said. */
const userManager = (commandArguments: readonly string[]): Promise<string> => new Promise((done, failed) => {
  execFile("systemctl", ["--user", ...commandArguments], { timeout: PROBE_MS }, (error, stdout, stderr) => {
    if (error === null) done(stdout);
    else failed(new Error(stderr.trim().split("\n", 1)[0] || error.message));
  });
});

/** Run `argv` on this process's terminal with `environment`, forwarding the signals that would end this process; 128 + n for one ended by signal n. */
function runCommand(argv: readonly string[], environment: NodeJS.ProcessEnv): Promise<number> {
  const [file = "", ...commandArguments] = argv;
  return new Promise((done) => {
    const child = spawn(file, commandArguments, { stdio: "inherit", env: environment });
    const ended = endingWith(done, forwardSignals((signal) => child.kill(signal)));
    child.on("error", (error) => ended(notStarted(file, error)));
    child.on("close", (code, signal) => ended(exitCodeOf(code, signal)));
  });
}

/** What ends a run: `stop` forwarding signals, then hand its exit code to `done`. */
const endingWith = (done: ExitCallback, stop: StopForwarding) => (code: number): void => {
  stop();
  done(code);
};

/** A child's exit `code`, or 128 + n for one ended by the `signal` n. PURE. */
const exitCodeOf = (code: number | null, signal: NodeJS.Signals | null): number => code ?? SIGNAL_EXIT_BASE + (signal === null ? 0 : constants.signals[signal]);

/** Hand `forward` each signal that would end this process, until the answer is called. */
function forwardSignals(forward: SignalForward): StopForwarding {
  for (const signal of FORWARDED) process.on(signal, forward);
  return () => {
    for (const signal of FORWARDED) process.off(signal, forward);
  };
}

/** Say that `file` did not start, for what `error` says. */
function notStarted(file: string, error: Error): number {
  process.stderr.write(`budget: ${file} did not start: ${error.message}\n`);
  return NOT_STARTED_EXIT;
}
