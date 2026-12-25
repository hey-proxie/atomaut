// @ts-check
/**
 * Every read and every act is a dependency, so no test reboots anything: `run` is the one way a process is started, and the privileged command is a constant that `runPrivileged` compares by value before it spawns. The sudoers grant is `/usr/bin/systemctl reboot` and nothing else, and this file must not ask for more. The run has no root, so the chairman applies the hang settings with `HANG_APPLY`. Nothing here writes under `/etc`, so no check can put `softlockup_panic=1` back.
 */
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { inspect } from "node:util";
import { readAgents } from "./agents/herdr-agents.ts";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { HOME_CHECKOUT } from "./project/project-config.ts";
import { persistentRoles } from "./project/project-roles.ts";
import { stateEntryPath } from "./host/host-config.ts";
import { hostSettings } from "./install/instance-queue.ts";
import { readBootId, rebootHoldStore } from "./install/update/reboot-hold.ts";
import { LIVE_TICKET_READS, ticketHolds } from "./install/ticket-drain.ts";
import { failureOf, holdStarts, liveRebootHost, notPutBack, putBack, putBackWords, startTickTimer, stopTickTimer, untilBoot, waitUntilDrained,
  type DrainDeps, type RebootHost, type StillStopped } from "./install/update/reboot-drain.ts";
import { readBack } from "./install/update/reboot-read-back.ts";
import { kernelReading } from "./host-kernel/kernel-release-reading.ts";
import { type KernelReading } from "./host-kernel/kernel-release-reading.types.ts";
import { recordStore } from "./host-kernel/reboot-record.ts";
import { type RebootRecord, type RecordStore } from "./host-kernel/reboot-record.types.ts";
import { followStreak, rebootExitCode } from "./host-kernel/deferral-streak.ts";
import { type RebootOutcome, type Streak, type StreakSeams } from "./host-kernel/deferral-streak.types.ts";
import { hostExposure } from "./plugins/host-exposure.ts";
import { rows } from "./plugins/rows.ts";
import { asRoot, codeOf, describe, hangConfigFindings, HANG_CONF, pathOf, realHostReads, standing } from "./host/hang-settings.ts";
import type { HostReads } from "./host/hang-settings.types.ts";
import type { Finding } from "./host/hang-settings.types.ts";
import { assertServiceManagerAllowed } from "./plugins/service-manager-under-tests.ts";

export { hangConfigFindings as hangConfFindings, HANG_APPLY, HANG_CONF, HANG_CONF_PATH, HANG_SETTINGS, realHostReads } from "./host/hang-settings.ts";
export type { HostReads } from "./host/hang-settings.types.ts";
export type { Finding } from "./host/hang-settings.types.ts";
export { DRAIN_BOUND_MS, DRAIN_POLL_MS, rebootUnits, type RebootHost } from "./install/update/reboot-drain.ts";
export { readBack, type ReadBackDeps } from "./install/update/reboot-read-back.ts";
export { kernelReading, parseRelease } from "./host-kernel/kernel-release-reading.ts";
export { type KernelReading } from "./host-kernel/kernel-release-reading.types.ts";
export { recordStore } from "./host-kernel/reboot-record.ts";
export { type RebootRecord, type RecordStore } from "./host-kernel/reboot-record.types.ts";

/** THE ONE PRIVILEGED COMMAND the host grants. A new element here is a new sudoers line, which is `ceo`'s and the chairman's to give. */
export const REBOOT_ARGV = Object.freeze(["sudo", "systemctl", "reboot"]);
const DAY_MS = 24 * 60 * 60_000;

const KDUMP_LOADED_PATH = "/sys/kernel/kexec_crash_loaded";
const KDUMP_APPLY = "sudo sed -i 's/^USE_KDUMP=0/USE_KDUMP=1/' /etc/default/kdump-tools && sudo systemctl restart kdump-tools";
export const PSTORE_ROOT = "/var/lib/systemd/pstore";
const PSTORE_APPLY = `sudo setfacl -R -m g:adm:rX -m d:g:adm:rX ${PSTORE_ROOT} /var/crash`;

const realUname = () => execFileSync("uname", ["-r"], { encoding: "utf8", timeout: 10_000 });
const realBootEntries = () => readdirSync("/boot");

/**
 * WHAT `host:check` RAISES, as FINDINGS (which wake a session; a note does not): the loop guard, a reboot nobody has read back, and the crash preparedness
 * (the hang settings, kdump, the crash records). The read-back is owed to the row that asked, and a finding is how the org learns that it is, since nothing else runs after a boot.
 * `crashSettings: false` leaves the preparedness out, for a host that is not an agent host (no user systemd): a laptop has no such file and is not drifted.
 * @param deps the seams and options, all optional
 * @param deps.uname reads the running release
 * @param deps.bootEntries lists the names in `/boot`
 * @param deps.store the record of the last reboot
 * @param deps.now the clock, in ms
 * @param deps.bootedAt when this boot happened, in ms
 * @param deps.reads the host reads the checks make
 * @param deps.crashSettings whether the crash preparedness is checked
 */
export function kernelFindings({ uname = realUname, bootEntries = realBootEntries, store = recordStore, now = Date.now, bootedAt = realBootedAt, reads = realHostReads, crashSettings = true }: { uname?: () => string; bootEntries?: () => string[]; store?: () => RecordStore; now?: () => number; bootedAt?: () => number; reads?: HostReads; crashSettings?: boolean; } = {}): Finding[] {
  const preparedness = crashSettings ? [...hangConfigFindings(reads), ...kdumpFindings(reads), ...crashRecordsFindings(reads)] : [];
  const last = lastRecordOf(store);
  if ("unread" in last) {
    return [{ unit: "kernel", problem: "NOT READ", detail: `the record of the last reboot could not be read (${last.unread}), so the 24 h loop guard is blind.` }, ...preparedness];
  }
  const older = stillOlderFinding(last.record, kernelReading(uname, bootEntries), now());
  return [...readBackFindings(last.record, bootedAt), ...(older === null ? [] : [older]), ...preparedness];
}

function lastRecordOf(store: () => RecordStore): { record: RebootRecord | null } | { unread: string } {
  try {
    return { record: store().read() };
  } catch (cause) {
    return { unread: describe(cause) };
  }
}

/**
 * CRASH RECORDS THIS USER CAN READ. A refusal on the archive or on any file of its newest record is the finding, since a diagnosis would then need root; an archive that is
 * not there holds no record, so it is not one. Any other failure is `NOT READ`. The finding names the path the file system refused.
 * @param reads the host reads
 */
export function crashRecordsFindings(reads: HostReads): Finding[] {
  const refused = firstUnreadCrashRecord(reads);
  if (refused === null) return [];
  const { at, cause } = refused;
  if (codeOf(cause) === "ENOENT" && at === PSTORE_ROOT) return [];
  if (codeOf(cause) !== "EACCES" && codeOf(cause) !== "EPERM") return [standing("crash records", "NOT READ", `the crash records under ${PSTORE_ROOT} could not be checked (${describe(cause)}).`)];
  return [asRoot(standing("crash records", "CRASH RECORDS NOT READABLE", `${at} is refused to this user, so the next crash needs root to diagnose. As root: \`${PSTORE_APPLY}\`.`), PSTORE_APPLY)];
}

function firstUnreadCrashRecord(reads: HostReads): { at: string; cause: unknown } | null {
  let at = PSTORE_ROOT;
  try {
    for (const record of newestPstoreRecords(reads)) {
      at = record;
      reads.readFile(record);
    }
    return null;
  } catch (cause) {
    return { at: pathOf(cause) ?? at, cause };
  }
}

/**
 * The files of the newest numbered folder that holds any, under the pstore archive (`<boot stamp>/<nnn>/<file>`), newest first by number and not by spelling. systemd-pstore writes the
 * directories world-readable and the FILES 0600 root, so listing the archive proves nothing: the files are what get opened. An entry that is not a folder is passed over.
 * @param reads the host reads
 * @param reads.listDir lists the names in a folder
 * @param root the archive folder to search
 */
export function newestPstoreRecords({ listDir }: HostReads, root: string = PSTORE_ROOT): string[] {
  const walk = (dir: string, depth: number): string[] => {
    const names = newestFirst(listDir(dir));
    if (depth === 0) return names.map((name) => join(dir, name));
    for (const name of names) {
      const found = walkDeeper({ dir, name, depth, walk });
      if (found !== null) return found;
    }
    return [];
  };
  return walk(root, 2);
}

function newestFirst(names: string[]): string[] {
  return [...names].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}

function walkDeeper({ dir, name, depth, walk }: { dir: string; name: string; depth: number; walk: (dir: string, depth: number) => string[]; }): string[] | null {
  try {
    const found = walk(join(dir, name), depth - 1);
    return found.length > 0 ? found : null;
  } catch (cause) {
    if (codeOf(cause) === "ENOTDIR") return null;
    throw cause;
  }
}

/**
 * KDUMP LOADED: `/sys/kernel/kexec_crash_loaded` reads 1 once `kdump-tools` has loaded the capture kernel. Without it the next crash leaves the pstore excerpt and no dump.
 * @param reads the host reads
 * @param reads.readFile reads a file as text
 */
export function kdumpFindings({ readFile }: HostReads): Finding[] {
  const read = kdumpLoadedText(readFile);
  if ("unread" in read) {
    return [standing("kdump", "NOT READ", `${KDUMP_LOADED_PATH} could not be read (${read.unread}), so whether kdump is loaded is unknown, not "yes".`)];
  }
  const loaded = read.text;
  if (loaded === "1") return [];
  return [asRoot(standing("kdump", "KDUMP NOT LOADED",
    `${KDUMP_LOADED_PATH} reads ${loaded}: the next crash leaves the pstore excerpt and no full dump. As root: \`${KDUMP_APPLY}\`; then \`cat ${KDUMP_LOADED_PATH}\` reads 1.`), KDUMP_APPLY)];
}

function kdumpLoadedText(readFile: HostReads["readFile"]): { text: string } | { unread: string } {
  try {
    return { text: readFile(KDUMP_LOADED_PATH).trim() };
  } catch (cause) {
    return { unread: describe(cause) };
  }
}

/**
 * THE LOOP GUARD, as a finding: the host was rebooted by this module inside 24 h and a newer kernel is still not running, because either the
 * boot loader chose the old one or a still newer one arrived. A second reboot would repeat the first, so it is raised instead.
 * @param record the record of the last reboot, or null
 * @param reading the kernel reading
 * @param now the current time, in ms
 */
export function stillOlderFinding(record: RebootRecord | null, reading: KernelReading, now: number): Finding | null {
  if (record === null || reading.state !== "newer" || now - record.at >= DAY_MS) return null;
  const cause = reading.installed === record.to ? "the boot loader chose the old kernel again" : `a newer kernel (${reading.installed}) arrived since`;
  return { unit: "kernel", problem: "REBOOTED INSIDE 24 H, NEWER KERNEL STILL NOT RUNNING",
    detail: `rebooted at ${new Date(record.at).toISOString()} from ${record.from} to reach ${record.to}; the host runs ${reading.running} and ${reading.installed} `
      + `is installed, so ${cause}. NO second reboot is made inside 24 h: read the boot loader's default (\`grub-editenv list\`, \`/etc/default/grub\`) and decide.` };
}

/**
 * THE READ-BACK FINDING. A refused /proc/uptime read is `NOT READ` rather than an exception, since `host:check` must not crash on it, and it is
 * raised only while a record with no read-back exists: with none, there is nothing the boot time could make owed.
 * @param record the record of the last reboot, or null
 * @param bootedAt when this boot happened, in ms
 */
function readBackFindings(record: RebootRecord | null, bootedAt: () => number): Finding[] {
  if (record === null || record.readBackAt !== undefined) return [];
  const booted = bootTimeOf(bootedAt);
  if ("unread" in booted) {
    return [{ unit: "kernel", problem: "NOT READ", detail: `the boot time could not be read (${booted.unread}), so whether the reboot recorded at ${new Date(record.at).toISOString()} has been read back is not known.` }];
  }
  if (!readBackOwed(record, booted.at)) return [];
  return [{ unit: "kernel", problem: "REBOOT NOT READ BACK",
    detail: `the host rebooted at ${new Date(record.at).toISOString()} (${record.from} to ${record.to}) and nothing has posted the reading yet: \`node src/host-kernel.ts --read-back\`.` }];
}

function bootTimeOf(bootedAt: () => number): { at: number } | { unread: string } {
  try {
    return { at: bootedAt() };
  } catch (cause) {
    return { unread: describe(cause) };
  }
}

/** @returns when this boot happened, in ms */
function realBootedAt(): number { return Date.now() - Number(readFileSync("/proc/uptime", "utf8").split(" ")[0]) * 1000; }

export type RebootDeps = DrainDeps & { uname: () => string, bootEntries: () => string[], store: RecordStore, host: () => RebootHost, row?: number };
export type RebootResult = StillStopped & { outcome: RebootOutcome, reading?: KernelReading, finding?: Finding, held?: string[], error?: string };

/**
 * IS THE READ-BACK OWED: a record exists, none has been posted, and the host booted after it was written (`bootedAt` from /proc/uptime).
 * @param record the record of the last reboot, or null
 * @param bootedAt when this boot happened, in ms
 */
export function readBackOwed(record: RebootRecord | null, bootedAt: number): boolean {
  return record !== null && record.readBackAt === undefined && bootedAt >= record.at;
}

async function main() {
  refuseUnknownFlags(["--reboot", "--read-back", "--hang-conf", "--row", "--self"], { entry: import.meta.url, command: "node src/host-kernel.ts" });
  const flags = process.argv.slice(2);
  if (flags.includes("--hang-conf")) return printHangConf(flags);
  if (flags.includes("--read-back")) return readBackMain();
  if (!flags.includes("--reboot")) return printKernelNotes();
  return rebootMain(flags);
}

function printHangConf(flags: string[]) {
  if (flags.some((f) => f !== "--hang-conf")) return refuseHangConf();
  process.stdout.write(HANG_CONF);
}

function refuseHangConf() {
  process.stderr.write("node src/host-kernel.ts: --hang-conf only prints the file text; run it alone.\n");
  process.exitCode = 1;
}

function printKernelNotes() {
  const notes = kernelNotes();
  process.stdout.write(notes.length === 0 ? "kernel: the running kernel is the newest installed.\n" : notes.map((n) => `kernel: ${n.problem}\n`).join(""));
}

async function rebootMain(flags: string[]) {
  const row = valueOf(flags, "--row");
  const self = valueOf(flags, "--self");
  const { line, exitCode } = await rebootAndReport({ run: realRun, uname: realUname, bootEntries: realBootEntries, agents: () => readAgents(), store: recordStore(),
    now: Date.now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), ignoreSeats: self === undefined ? [] : [self],
    host: liveRebootHost, ticketHolds: (ignored) => ticketHolds(LIVE_TICKET_READS, ignored),
    hold: rebootHoldStore({ stateDir: () => hostSettings()?.stateDir ?? null, bootId: readBootId }),
    ...(row === undefined ? {} : { row: Number(row) }) },
    liveDeferrals());
  process.stdout.write(`${line}\n`);
  if (exitCode !== 0) process.exitCode = exitCode;
}

const liveDeferrals = (): StreakSeams => ({ path: stateEntryPath("kernel-reboot-deferrals.json"), now: Date.now, bootId: readBootId });

/**
 * The drained reboot with what `--reboot` says and exits with. A throw is said too: the board quotes the last journal entry, and a stack's tail says nothing.
 * @param deps the seams the reboot runs through
 * @param deferrals where the run of deferrals is kept
 * @param trace takes a throw's stack and causes, before the line, so the line stays the last entry
 */
export async function rebootAndReport(deps: RebootDeps, deferrals: StreakSeams, trace: (text: string) => void = (text) => process.stderr.write(text)): Promise<{ line: string; exitCode: 0 | 1 }> {
  try {
    return await reportOfTry(deps, deferrals);
  } catch (cause) {
    trace(`${inspect(cause)}\n`);
    return { line: oneLine(`kernel: reboot FAILED: ${describe(cause)}`), exitCode: 1 };
  }
}

/**
 * @param flags the command-line arguments
 * @param name the flag whose value is read
 */
function valueOf(flags: string[], name: string): string | undefined {
  const at = flags.indexOf(name);
  return at === -1 ? undefined : flags[at + 1];
}

/**
 * @param argv the command and its arguments
 * @param spawn what starts the program
 */
export function realRun(argv: string[], spawn: (file: string, args: string[], options: ExecFileSyncOptionsWithStringEncoding) => string = execFileSync): string {
  const [command, ...args] = argv;
  assertServiceManagerAllowed(command, args);
  return spawn(command, args, { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * One try at the reboot, counted in the run of deferrals, as its line and exit status.
 * @param deps the seams the reboot runs through
 * @param deferrals where the run of deferrals is kept
 */
async function reportOfTry(deps: RebootDeps, deferrals: StreakSeams): Promise<{ line: string; exitCode: 0 | 1 }> {
  const result = await drainedReboot(deps);
  const streak = followStreak(result.outcome, deferrals);
  return { line: rebootReport(result, streak), exitCode: rebootExitCode(result.outcome, streak) };
}

/** Each line of `text` is a journal entry of its own, and the board quotes only the last: an error's line breaks must not split a report. */
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * @param result the outcome of the reboot
 * @param streak what the run of deferrals says of it
 * @returns what the caller says aloud, on one line, including a deferral
 */
export function rebootReport(result: RebootResult, streak: Streak = {}): string {
  const fault = streak.fault === undefined || streak.unrecorded ? "" : ` !! ${streak.fault}.`;
  return oneLine(`${outcomeWords(result, streak)}${fault}`);
}

function outcomeWords(result: RebootResult, streak: Streak): string {
  switch (result.outcome) {
    case "not-needed": return `kernel: ${result.reading?.running} is the newest installed; no reboot.`;
    case "not-read": return `kernel: NOT READ -- ${result.reading?.why ?? result.error}; no reboot.`;
    case "refused-loop": return `kernel: reboot REFUSED. ${result.finding?.detail}`;
    case "timer-not-stopped": return `kernel: no reboot; the tick timer could not be stopped (${result.error}), so nothing was drained.`;
    case "starts-not-held": return `kernel: no reboot; the board's starts could not be held (${result.error}), so nothing was drained.${notPutBack(result)}`;
    case "deferred": return deferredReport(result, streak);
    case "reboot-failed": return `kernel: \`${REBOOT_ARGV.join(" ")}\` failed (${result.error}); the record is put back${putBackWords(result)}.${notPutBack(result)}`;
    default: return `kernel: rebooting from ${result.reading?.running} to ${result.reading?.installed}${untilBoot(result.host)}.`;
  }
}

/**
 * A deferral that makes the service fail leads with why, because the board quotes only the start of the line.
 * @param result the deferred try
 * @param streak what the run of deferrals says of it
 * @param streak.overdueSince when an overdue run began
 * @param streak.unrecorded whether this deferral could not be counted
 * @param streak.fault why not
 */
function deferredReport(result: RebootResult, { overdueSince, unrecorded, fault }: Streak): string {
  const held = result.held?.join("; ");
  const rest = `${putBackWords(result)}.${notPutBack(result)}`;
  if (unrecorded) return `kernel: reboot DEFERRED and NOT RECORDED: ${fault}. Held by: ${held}${rest}`;
  if (overdueSince === undefined) return `kernel: reboot DEFERRED${putBackWords(result)}. Held by: ${held}.${notPutBack(result)}`;
  return `kernel: reboot to ${result.reading?.installed} DEFERRED since ${new Date(overdueSince).toISOString().slice(0, 10)}, held by: ${held}${rest}`;
}

/**
 * THE DRAINED REBOOT, in the order #3846 ran by hand: stop what starts work (the tick timer on an org-mode host, the board's starts on one that serves tickets), wait until nothing is mid-turn, `sudo systemctl reboot`.
 * Both are put back on every road that does not end in a reboot. It is never forced: a seat or a run still busy at {@link DRAIN_BOUND_MS} defers.
 * The record is written BEFORE the reboot (the process does not outlive it) and put back if the command fails.
 * @param deps the seams the reboot runs through
 */
export async function drainedReboot(deps: RebootDeps): Promise<RebootResult> {
  const reading = kernelReading(deps.uname, deps.bootEntries);
  if (reading.state === "not-read") return { outcome: "not-read", reading };
  if (reading.state === "current") return { outcome: "not-needed", reading };
  const last = lastReboot(deps);
  if ("unread" in last) return { outcome: "not-read", reading, error: `the record of the last reboot: ${last.unread}` };
  const finding = stillOlderFinding(last.record, reading, deps.now());
  if (finding !== null) return { outcome: "refused-loop", reading, finding };
  const facts = hostFacts(deps);
  if ("unread" in facts) return { outcome: "not-read", reading, error: `the host's unit prefix and mode: ${facts.unread}` };
  return stopAndDrain(deps, { host: facts.host, reading, previous: last.record });
}

function hostFacts({ host }: RebootDeps): { host: RebootHost; } | { unread: string; } {
  try { return { host: host() }; } catch (cause) { return { unread: describe(cause) }; }
}

type PendingReboot = Readonly<{ host: RebootHost; reading: KernelReading; previous: RebootRecord | null }>;

/**
 * Stop what starts work, then drain.
 * @param deps the seams the reboot runs through
 * @param pending the host, the kernel reading and the record to restore
 */
async function stopAndDrain(deps: RebootDeps, pending: PendingReboot): Promise<RebootResult> {
  const { host, reading } = pending;
  const unstopped = stopTickTimer(deps, host);
  if (unstopped !== undefined) return { outcome: "timer-not-stopped", reading, host, error: unstopped };
  const unheld = holdStarts(deps, host);
  if (unheld !== undefined) return { outcome: "starts-not-held", reading, host, error: unheld, timerRestartError: startTickTimer(deps, host) };
  return drainThenReboot(deps, pending);
}

/**
 * Puts back what was stopped or held unless the host is rebooting, a throw included.
 * @param deps the seams the reboot runs through
 * @param pending the host, the kernel reading and the record to restore
 */
async function drainThenReboot(deps: RebootDeps, pending: PendingReboot): Promise<RebootResult> {
  const result = await rebootWhenDrained(deps, pending).catch((cause) => {
    throw withWarnings(cause, notPutBack({ host: pending.host, ...putBack(deps, pending.host) }));
  });
  return result.outcome === "rebooted" ? result : { ...result, ...putBack(deps, pending.host) };
}

/** `cause` as it is, or, when something could not be put back, an error that says so too, in `warnings`. */
function withWarnings(cause: unknown, warnings: string): unknown {
  return warnings === "" ? cause : new Error(`${describe(cause)}.${warnings}`, { cause });
}

async function rebootWhenDrained(deps: RebootDeps, { host, reading, previous }: PendingReboot): Promise<RebootResult> {
  const held = await waitUntilDrained(deps, host);
  if (held.length > 0) return { outcome: "deferred", reading, host, held };
  deps.store.write({ at: deps.now(), from: String(reading.running), to: String(reading.installed), ...(deps.row === undefined ? {} : { row: deps.row }) });
  const failed = failureOf(() => runPrivileged([...REBOOT_ARGV], deps.run));
  if (failed === undefined) return { outcome: "rebooted", reading, host };
  deps.store.write(previous);
  return { outcome: "reboot-failed", reading, host, error: failed };
}

/**
 * THE ONLY WAY A PRIVILEGED PROCESS STARTS.
 * @param argv the command to run, which must be the granted one
 * @param run the runner that starts it
 */
export function runPrivileged(argv: string[], run: (argv: string[]) => string) {
  if (argv.length !== REBOOT_ARGV.length || argv.some((word, i) => word !== REBOOT_ARGV[i])) {
    throw new Error(`refusing to run \`${argv.join(" ")}\` with privilege: the only granted command is \`${REBOOT_ARGV.join(" ")}\``);
  }
  return run(argv);
}

/**
 * @param deps the seams the reboot runs through
 * @param deps.store the record store
 */
function lastReboot({ store }: RebootDeps): { record: RebootRecord | null; } | { unread: string; } {
  try { return { record: store.read() }; } catch (cause) { return { unread: describe(cause) }; }
}

/**
 * THE NOTE `host:check` prints (none when equal or when the running kernel is newer). A refused read is reported, not omitted.
 * @param deps the seams, all optional
 * @param deps.uname reads the running release
 * @param deps.bootEntries lists the names in `/boot`
 */
export function kernelNotes({ uname = realUname, bootEntries = realBootEntries }: { uname?: () => string; bootEntries?: () => string[]; } = {}): Finding[] {
  const reading = kernelReading(uname, bootEntries);
  if (reading.state === "current") return [];
  if (reading.state === "not-read") return [{ unit: "kernel", problem: "NOT READ", detail: `${reading.why}. Whether a newer kernel is installed is unknown, not "no".` }];
  return [{ unit: "kernel", problem: `newer kernel installed, not running: ${reading.installed} over ${reading.running}`,
    detail: "apt installed it and the host has not booted it. The drained reboot is `node src/host-kernel.ts --reboot`: it stops the tick timer or holds the board's starts, waits for "
      + "no agent mid-turn, no live run and no host job, runs `sudo systemctl reboot` (the one granted command) and reads the host back after boot." }];
}

/** After boot: read the host back, and post it on the row that asked (the record carries it). */
async function readBackMain() {
  const store = recordStore();
  const record = store.read();
  if (record === null || !readBackOwed(record, realBootedAt())) { process.stdout.write("kernel: no read-back is owed.\n"); return; }
  const lines = await readBack({ run: realRun, host: liveRebootHost, uname: realUname, agents: () => readAgents(), seats: () => persistentRoles(),
    proc: (name) => readFileSync(`/proc/sys/kernel/${name}`, "utf8"), tracePages: realTracePages });
  const body = `Kernel reboot read back (${record.from} -> ${record.to}), a reading at a moment:\n${lines.join("\n")}\n`;
  process.stdout.write(body);
  if (record.row !== undefined) postToRow(record.row, body);
  store.write({ ...record, readBackAt: Date.now() });
}

/**
 * The read-back goes on the row that asked, the body on standard input and the program run in the project's checkout, which is what aims it at the project's repository.
 * @param row the row that asked
 * @param body the text to post
 */
function postToRow(row: number, body: string) {
  rows().commentOnCheckoutRowByInput({ number: row, body, cwd: HOME_CHECKOUT, timeoutMs: 60_000 });
}

/** The trace pages as the exposure serves them: the first web address it publishes, fetched. */
async function realTracePages(): Promise<string> {
  const [host] = (await hostExposure()).served();
  if (host === undefined) throw new Error("the exposure publishes no web address");
  const response = await fetch(`https://${host}/`, { signal: AbortSignal.timeout(15_000) });
  return `https://${host}/ answered ${response.status}, ${(await response.text()).length} characters`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
