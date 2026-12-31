// @ts-check
/** The machine `atomaut budget` acts on (HEY-143): its jobserver's socket, its own figures, `systemd-run` and its processes. */
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, readlinkSync } from "node:fs";

import { attempt } from "../../lib/attempt.ts";
import { clearLeaseWait, labelWithTicket, recordLeaseWait } from "../../suite-slots/suite-slot-record.ts";
import { sayingAgain, waitReport } from "../../suite-slots/suite-slot-wait-report.ts";
import type { ReasonNow } from "../../suite-slots/suite-slot-wait-report.types.ts";
import { oneLine, recordWait, SLOT_DIR_MODE, slotDirectory, WAIT_POLL_MS, WAIT_REPORT_MS } from "../../suite-slots/suite-slots-program.ts";
import { unleasedHoldersIn } from "../../suite-slots/unleased-holders.ts";
import { hostSettingsOf } from "../worktree-command.ts";
import type { CommandDependencies, EndWait, LeaseAnswered } from "./index.types.ts";
import { sliceOf } from "./leased-command/command-cap.ts";
import { liveCheckoutReads } from "./leased-command/command-key.ts";
import { runInterruptibly } from "./leased-command/interrupted-command.ts";
import type { Output } from "./leased-command/interrupted-command.types.ts";
import { UNWATCHED } from "./leased-command/output-loss.ts";
import { liveShareSeams } from "./share/share-seams.ts";

const PROBE_MS = 10_000;

/** This machine's jobserver, figures, `systemd-run` and processes, for a caller with `environment`, whose command an `output` that is lost interrupts. */
export function liveDependencies(environment: NodeJS.ProcessEnv = process.env, output: Output = UNWATCHED): CommandDependencies {
  return {
    env: environment, pid: process.pid, ...ownPidNamespace(), now: Date.now,
    out: (line) => void process.stdout.write(`${line}\n`),
    ...liveShareSeams(environment, () => hostSettingsOf(environment).stateDir),
    canScope, leaseWait: () => namedLeaseWait(environment), suiteWait: (reason, reasonNow) => recordedSuiteWait(environment, reason, reasonNow), unleasedHolders: () => unleasedHoldersIn(slotDirectory(environment), Date.now()),
    cgroup: ownCgroup, ownCgroupFile, sliceMemoryEvents,
    ...liveCheckoutReads,
    systemctl: userManager,
    run: (argv, commandEnvironment, how) => runInterruptibly(argv, commandEnvironment, { output, ...how }),
  };
}

/** The pid namespace of this process, as `pidNamespace`; nothing where `/proc` does not say. */
function ownPidNamespace(): Pick<CommandDependencies, "pidNamespace"> {
  const read = attempt(() => readlinkSync("/proc/self/ns/pid"));
  return read.ok ? { pidNamespace: read.value } : {};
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

/** The text of `file` of this process's own cgroup, or null. */
function ownCgroupFile(file: string): string | null {
  const read = attempt(() => readFileSync(`/sys/fs/cgroup${ownCgroup()}/${file}`, "utf8"));
  return read.ok ? read.value : null;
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
