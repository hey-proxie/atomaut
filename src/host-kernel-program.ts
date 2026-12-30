// @ts-check
/**
 * Every read and every act is a dependency, so no test reboots anything. The privileged command is in `host-kernel/drained-reboot.ts`. The run has no root, so the chairman applies the hang settings with `HANG_APPLY`. Nothing here writes under `/etc`, so no check can put `softlockup_panic=1` back.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

import { readAgents } from "./agents/herdr-agents.ts";
import { describe, HANG_CONF, hangConfigFindings, realHostReads } from "./host/hang-settings.ts";
import type { Finding } from "./host/hang-settings.types.ts";
import { stateEntryPath } from "./host/host-config.ts";
import type { BootTimeRead, Clock, CommandSpawner, KernelFindingsOptions, KernelNotesOptions, LastRecordRead, RecordStoreSource } from "./host-kernel.types.ts";
import { crashRecordsFindings, kdumpFindings } from "./host-kernel/crash-preparedness.ts";
import type { StreakSeams } from "./host-kernel/deferral-streak.types.ts";
import { kernelReading } from "./host-kernel/kernel-release-reading.ts";
import { stillOlderFinding } from "./host-kernel/loop-guard.ts";
import { recordStore } from "./host-kernel/reboot-record.ts";
import type { RebootRecord } from "./host-kernel/reboot-record.types.ts";
import { rebootAndReport } from "./host-kernel/reboot-report.ts";
import { hostSettings } from "./install/instance-queue.ts";
import { LIVE_TICKET_READS, ticketHolds } from "./install/ticket-drain.ts";
import { liveRebootHost } from "./install/update/reboot-drain.ts";
import { readBootId, rebootHoldStore } from "./install/update/reboot-hold.ts";
import { readBack } from "./install/update/reboot-read-back.ts";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { hostExposure } from "./plugins/activation/host-exposure.ts";
import { assertServiceManagerAllowed } from "./plugins/programs/service-manager-under-tests.ts";
import { rows } from "./plugins/rows.ts";
import { HOME_CHECKOUT } from "./project/project-config.ts";
import { persistentRoles } from "./project/project-roles.ts";
export { HANG_APPLY, HANG_CONF, HANG_CONF_PATH, HANG_SETTINGS, hangConfigFindings as hangConfigFindings, realHostReads } from "./host/hang-settings.ts";
export type { Finding, HostReads } from "./host/hang-settings.types.ts";
export { kernelReading, parseRelease } from "./host-kernel/kernel-release-reading.ts";
export type { KernelReading } from "./host-kernel/kernel-release-reading.types.ts";
export { recordStore } from "./host-kernel/reboot-record.ts";
export type { RebootRecord, RecordStore } from "./host-kernel/reboot-record.types.ts";
export { DRAIN_BOUND_MS, DRAIN_POLL_MS, rebootUnits } from "./install/update/reboot-drain.ts";
export type { RebootHost } from "./install/update/reboot-drain.types.ts";
export { readBack } from "./install/update/reboot-read-back.ts";
export type { ReadBackDependencies as ReadBackDeps } from "./install/update/reboot-read-back.types.ts";

const realUname = () => execFileSync("uname", ["-r"], { encoding: "utf8", timeout: 10_000 });
const realBootEntries = () => readdirSync("/boot");

/**
 * WHAT `host:check` RAISES, as FINDINGS (which wake a session; a note does not): the loop guard, a reboot nobody has read back, and the crash preparedness
 * (the hang settings, kdump, the crash records). The read-back is owed to the row that asked, and a finding is how the org learns that it is, since nothing else runs after a boot.
 * `crashSettings: false` leaves the preparedness out, for a host that is not an agent host (no user systemd): a laptop has no such file and is not drifted.
 * @param dependencies the seams and options, all optional
 * @param dependencies.uname reads the running release
 * @param dependencies.bootEntries lists the names in `/boot`
 * @param dependencies.store the record of the last reboot
 * @param dependencies.now the clock, in ms
 * @param dependencies.bootedAt when this boot happened, in ms
 * @param dependencies.reads the host reads the checks make
 * @param dependencies.crashSettings whether the crash preparedness is checked
 */
export function kernelFindings({ uname = realUname, bootEntries = realBootEntries, store = recordStore, now = Date.now, bootedAt = realBootedAt, reads = realHostReads, crashSettings = true }: KernelFindingsOptions = {}): Finding[] {
  const preparedness = crashSettings ? [...hangConfigFindings(reads), ...kdumpFindings(reads), ...crashRecordsFindings(reads)] : [];
  const last = lastRecordOf(store);
  if ("unread" in last) {
    return [{ unit: "kernel", problem: "NOT READ", detail: `the record of the last reboot could not be read (${last.unread}), so the 24 h loop guard is blind.` }, ...preparedness];
  }
  const older = stillOlderFinding(last.record, kernelReading(uname, bootEntries), now());
  return [...readBackFindings(last.record, bootedAt), ...(older === null ? [] : [older]), ...preparedness];
}

function lastRecordOf(store: RecordStoreSource): LastRecordRead {
  try {
    return { record: store().read() };
  } catch (error) {
    return { unread: describe(error) };
  }
}

/**
 * THE READ-BACK FINDING. A refused /proc/uptime read is `NOT READ` rather than an exception, since `host:check` must not crash on it, and it is
 * raised only while a record with no read-back exists: with none, there is nothing the boot time could make owed.
 * @param record the record of the last reboot, or null
 * @param bootedAt when this boot happened, in ms
 */
function readBackFindings(record: RebootRecord | null, bootedAt: Clock): Finding[] {
  if (record === null || record.readBackAt !== undefined) return [];
  const booted = bootTimeOf(bootedAt);
  if ("unread" in booted) {
    return [{ unit: "kernel", problem: "NOT READ", detail: `the boot time could not be read (${booted.unread}), so whether the reboot recorded at ${new Date(record.at).toISOString()} has been read back is not known.` }];
  }
  if (!isReadBackOwed(record, booted.at)) return [];
  return [{ unit: "kernel", problem: "REBOOT NOT READ BACK",
    detail: `the host rebooted at ${new Date(record.at).toISOString()} (${record.from} to ${record.to}) and nothing has posted the reading yet: \`node src/host-kernel.ts --read-back\`.` }];
}

function bootTimeOf(bootedAt: Clock): BootTimeRead {
  try {
    return { at: bootedAt() };
  } catch (error) {
    return { unread: describe(error) };
  }
}

/** @returns when this boot happened, in ms */
function realBootedAt(): number { return Date.now() - Number(readFileSync("/proc/uptime", "utf8").split(" ", 1)[0]) * 1000; }

/**
 * IS THE READ-BACK OWED: a record exists, none has been posted, and the host booted after it was written (`bootedAt` from /proc/uptime).
 * @param record the record of the last reboot, or null
 * @param bootedAt when this boot happened, in ms
 */
export function isReadBackOwed(record: RebootRecord | null, bootedAt: number): boolean {
  return record !== null && record.readBackAt === undefined && bootedAt >= record.at;
}

export async function main() {
  refuseUnknownFlags(["--reboot", "--read-back", "--hang-conf", "--row", "--self"], { entry: new URL("host-kernel.ts", import.meta.url).href, command: "node src/host-kernel.ts" });
  const flags = process.argv.slice(2);
  if (flags.includes("--hang-conf")) return printHangConfig(flags);
  if (flags.includes("--read-back")) return readBackMain();
  if (!flags.includes("--reboot")) return printKernelNotes();
  return rebootMain(flags);
}

function printHangConfig(flags: string[]) {
  if (flags.some((f) => f !== "--hang-conf")) return refuseHangConfig();
  process.stdout.write(HANG_CONF);
}

function refuseHangConfig() {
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
    ...(row !== undefined && { row: Number(row) }) },
    liveDeferrals());
  process.stdout.write(`${line}\n`);
  if (exitCode !== 0) process.exitCode = exitCode;
}

const liveDeferrals = (): StreakSeams => ({ path: stateEntryPath("kernel-reboot-deferrals.json"), now: Date.now, bootId: readBootId });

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
export function realRun(argv: string[], spawn: CommandSpawner = execFileSync): string {
  const [command, ...arguments_] = argv;
  assertServiceManagerAllowed(command, arguments_);
  return spawn(command, arguments_, { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * THE NOTE `host:check` prints (none when equal or when the running kernel is newer). A refused read is reported, not omitted.
 * @param dependencies the seams, all optional
 * @param dependencies.uname reads the running release
 * @param dependencies.bootEntries lists the names in `/boot`
 */
export function kernelNotes({ uname = realUname, bootEntries = realBootEntries }: KernelNotesOptions = {}): Finding[] {
  const reading = kernelReading(uname, bootEntries);
  if (reading.state === "current") return [];
  if (reading.state === "not-read") return [{ unit: "kernel", problem: "NOT READ", detail: `${reading.why}. Whether a newer kernel is installed is unknown, not "no".` }];
  return [{ unit: "kernel", problem: `newer kernel installed, not running: ${reading.installed} over ${reading.running}`,
    detail: "apt installed it and the host has not booted it. The drained reboot is `node src/host-kernel.ts --reboot`: it holds the board's starts, waits for "
      + "no agent mid-turn, no live run and no host job, runs `sudo systemctl reboot` (the one granted command) and reads the host back after boot." }];
}

/** After boot: read the host back, and post it on the row that asked (the record carries it). */
async function readBackMain() {
  const store = recordStore();
  const record = store.read();
  if (record === null || !isReadBackOwed(record, realBootedAt())) { process.stdout.write("kernel: no read-back is owed.\n"); return; }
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
  const exposure = await hostExposure();
  const [host] = exposure.served();
  if (host === undefined) throw new Error("the exposure publishes no web address");
  const response = await fetch(`https://${host}/`, { signal: AbortSignal.timeout(15_000) });
  const text = await response.text();
  return `https://${host}/ answered ${response.status}, ${text.length} characters`;
}
