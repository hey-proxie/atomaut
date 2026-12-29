// @ts-check
/** The machine `atomaut budget` acts on (HEY-143): its jobserver's socket, its own figures, `systemd-run` and its processes. */
import { execFile, spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { constants } from "node:os";

import { attempt } from "../../lib/attempt.ts";
import { clearLeaseWait, labelWithTicket, recordLeaseWait } from "../../suite-slots/suite-slot-record.ts";
import { sayingAgain, waitReport } from "../../suite-slots/suite-slot-wait-report.ts";
import type { ReasonNow } from "../../suite-slots/suite-slot-wait-report.types.ts";
import { oneLine, recordWait, SLOT_DIR_MODE, slotDirectory, WAIT_POLL_MS, WAIT_REPORT_MS } from "../../suite-slots/suite-slots-program.ts";
import { unleasedHoldersIn } from "../../suite-slots/unleased-holders.ts";
import { hostSettingsOf } from "../worktree-command.ts";
import type { ExitCallback, SignalForward, StopForwarding } from "./budget-host.types.ts";
import { sliceOf } from "./command-cap.ts";
import { liveCheckoutReads } from "./command-key.ts";
import type { CommandDependencies, EndWait, LeaseAnswered } from "./index.types.ts";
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
    canScope, leaseWait: () => namedLeaseWait(environment), suiteWait: (reason, reasonNow) => recordedSuiteWait(environment, reason, reasonNow), unleasedHolders: () => unleasedHoldersIn(slotDirectory(environment), Date.now()),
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

/**
 * Record in the suite-slot folder of `environment` that this process's suite waits to start, as every waiting suite does, and say why with the suites that run: `reason` at once, then what `reasonNow` reads. The
 * answer says the wait is over, and appends it to the log of waits.
 */
function recordedSuiteWait(environment: NodeJS.ProcessEnv, reason: string, reasonNow: ReasonNow): EndWait {
  const directory = madeSlotFolder(environment);
  const [began, label] = [Date.now(), oneLine(labelWithTicket(process.argv.slice(2).join(" "), environment))];
  const report = waitReport({ slotDir: directory, write, reportMs: WAIT_REPORT_MS, now: Date.now, label });
  const saying = sayingAgain(report, reasonNow, WAIT_POLL_MS);
  saying.told(reason);
  return () => {
    saying.stop();
    report.taken();
    noteWait(directory, began, label);
  };
}

/** The suite-slot folder of `environment`, made when it can be: one that cannot is said by what is then written in it. */
function madeSlotFolder(environment: NodeJS.ProcessEnv): string {
  const directory = slotDirectory(environment);
  attempt(() => mkdirSync(directory, { recursive: true, mode: SLOT_DIR_MODE }));
  return directory;
}

/** Append to the log of waits in `directory` the wait of the run `label` that `began` then and is over now. */
function noteWait(directory: string, began: number, label: string): void {
  recordWait({ slotDir: directory, index: "-", waited: Date.now() - began, label, at: Date.now(), write });
}

/** Say `text` on this process's stderr. */
function write(text: string): void {
  process.stderr.write(text);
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
