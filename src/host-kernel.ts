// @ts-check
/**
 * Every read and every act is a dependency, so no test reboots anything: `run` is the one way a process is started, and the privileged command is a constant that `runPrivileged` compares by value before it spawns. The sudoers grant is `/usr/bin/systemctl reboot` and nothing else, and this file must not ask for more. The run has no root, so the chairman applies the hang settings with `HANG_APPLY`. Nothing here writes under `/etc`, so no check can put `softlockup_panic=1` back.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readAgents } from "./herdr-agents.ts";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { HOME_CHECKOUT } from "./project-config.ts";
import { persistentRoles } from "./project-roles.ts";
import { stateEntryPath } from "./host-config.ts";
import { hostSettings } from "./install/instance-queue.ts";
import { readBootId, rebootHoldStore } from "./install/reboot-hold.ts";
import { LIVE_TICKET_READS, ticketHolds } from "./install/ticket-drain.ts";
import { failureOf, holdStarts, liveRebootHost, notPutBack, putBack, putBackWords, startTickTimer, stopTickTimer, untilBoot, waitUntilDrained,
  type DrainDeps, type RebootHost, type StillStopped } from "./install/reboot-drain.ts";
import { readBack } from "./install/reboot-read-back.ts";
import { hostExposure } from "./plugins/host-exposure.ts";
import { rows } from "./plugins/rows.ts";
import { asRoot, codeOf, describe, hangConfFindings, HANG_CONF, pathOf, realHostReads, standing, type Finding, type HostReads } from "./hang-settings.ts";

export { hangConfFindings, HANG_APPLY, HANG_CONF, HANG_CONF_PATH, HANG_SETTINGS, realHostReads, type Finding, type HostReads } from "./hang-settings.ts";
export { DRAIN_BOUND_MS, DRAIN_POLL_MS, rebootUnits, type RebootHost } from "./install/reboot-drain.ts";
export { readBack, type ReadBackDeps } from "./install/reboot-read-back.ts";

export type RebootRecord = { at: number, from: string, to: string, row?: number, readBackAt?: number };
export type RecordStore = { read: () => RebootRecord | null, write: (record: RebootRecord | null) => void };
export type KernelReading = { state: "newer" | "current" | "not-read", running?: string, installed?: string, why?: string };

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
  const preparedness = crashSettings ? [...hangConfFindings(reads), ...kdumpFindings(reads), ...crashRecordsFindings(reads)] : [];
  let record;
  try { record = store().read(); } catch (cause) {
    return [{ unit: "kernel", problem: "NOT READ", detail: `the record of the last reboot could not be read (${describe(cause)}), so the 24 h loop guard is blind.` }, ...preparedness];
  }
  const older = stillOlderFinding(record, kernelReading(uname, bootEntries), now());
  return [...readBackFindings(record, bootedAt), ...older === null ? [] : [older], ...preparedness];
}

/**
 * CRASH RECORDS THIS USER CAN READ. A refusal on the archive or on any file of its newest record is the finding, since a diagnosis would then need root; an archive that is
 * not there holds no record, so it is not one. Any other failure is `NOT READ`. The finding names the path the file system refused.
 * @param reads the host reads
 */
export function crashRecordsFindings(reads: HostReads): Finding[] {
  let at = PSTORE_ROOT;
  try {
    for (const record of newestPstoreRecords(reads)) { at = record; reads.readFile(record); }
  } catch (cause) {
    at = pathOf(cause) ?? at;
    if (codeOf(cause) === "ENOENT" && at === PSTORE_ROOT) return [];
    if (codeOf(cause) !== "EACCES" && codeOf(cause) !== "EPERM") return [standing("crash records", "NOT READ", `the crash records under ${PSTORE_ROOT} could not be checked (${describe(cause)}).`)];
    return [asRoot(standing("crash records", "CRASH RECORDS NOT READABLE", `${at} is refused to this user, so the next crash needs root to diagnose. As root: \`${PSTORE_APPLY}\`.`), PSTORE_APPLY)];
  }
  return [];
}

/**
 * The files of the newest numbered folder that holds any, under the pstore archive (`<boot stamp>/<nnn>/<file>`), newest first by number and not by spelling. systemd-pstore writes the
 * directories world-readable and the FILES 0600 root, so listing the archive proves nothing: the files are what get opened. An entry that is not a folder is passed over.
 * @param reads the host reads
 * @param reads.listDir lists the names in a folder
 * @param root the archive folder to search
 */
export function newestPstoreRecords({ listDir }: HostReads, root: string = PSTORE_ROOT): string[] {
  const newestFirst = (names: string[]) => [...names].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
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
  let loaded;
  try { loaded = readFile(KDUMP_LOADED_PATH).trim(); } catch (cause) {
    return [standing("kdump", "NOT READ", `${KDUMP_LOADED_PATH} could not be read (${describe(cause)}), so whether kdump is loaded is unknown, not "yes".`)];
  }
  if (loaded === "1") return [];
  return [asRoot(standing("kdump", "KDUMP NOT LOADED",
    `${KDUMP_LOADED_PATH} reads ${loaded}: the next crash leaves the pstore excerpt and no full dump. As root: \`${KDUMP_APPLY}\`; then \`cat ${KDUMP_LOADED_PATH}\` reads 1.`), KDUMP_APPLY)];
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
 * The record of the last reboot this module made, in the host's state directory. A record that exists and cannot be parsed THROWS: the loop
 * guard reading it as absent would reboot a host whose boot loader keeps choosing the old kernel, every time it is asked.
 * @param path the file that holds the record, in the state directory by default
 */
export function recordStore(path: string = stateEntryPath("kernel-reboot.json")): RecordStore {
  return {
    read() {
      let text;
      try { text = readFileSync(path, "utf8"); } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw new Error(`${path} could not be read`, { cause });
      }
      try { return JSON.parse(text); } catch (cause) { throw new Error(`${path} is not JSON`, { cause }); }
    },
    write(record) {
      if (record === null) { rmSync(path, { force: true }); return; }
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${JSON.stringify(record)}\n`);
    },
  };
}

/**
 * A read that was refused is `not-read`, never up to date: an unlisted `/boot` and an equal pair of kernels would otherwise look the same.
 * @param uname reads the running release
 * @param bootEntries lists the names in `/boot`
 */
export function kernelReading(uname: () => string, bootEntries: () => string[]): KernelReading {
  let running;
  let entries;
  try { running = uname().trim(); } catch (cause) { return { state: "not-read", why: `the running kernel (uname -r) could not be read: ${describe(cause)}` }; }
  try { entries = bootEntries(); } catch (cause) { return { state: "not-read", running, why: `/boot could not be listed: ${describe(cause)}` }; }
  const parsed = parseRelease(running);
  if (parsed === null) return { state: "not-read", running, why: `\`${running}\` is not a kernel release this reader knows how to order` };
  const installed = newestInstalled(entries, parsed.flavour);
  if (installed === null) return { state: "not-read", running, why: `/boot lists no \`vmlinuz-*-${parsed.flavour}\`, so what is installed is unknown rather than equal` };
  const order = compareNums(parseRelease(installed)?.nums ?? [], parsed.nums);
  return { state: order > 0 ? "newer" : "current", running, installed };
}

/**
 * Splits a release such as `7.0.0-38-generic` into its numbers and flavour.
 * @param release the kernel's release name
 * @returns the numbers and flavour, or null for a name that is not a kernel release
 */
export function parseRelease(release: string): { nums: number[]; flavour: string; } | null {
  const match = /^(\d+)\.(\d+)\.(\d+)-(\d+)-([a-z][\w.+]*)$/.exec(release);
  return match === null ? null : { nums: match.slice(1, 5).map(Number), flavour: match[5] };
}

/**
 * VERSION ORDER, never string order: `7.0.0-100` is newer than `7.0.0-38`.
 * @param left the numbers of one release
 * @param right the numbers of the other
 */
function compareNums(left: number[], right: number[]): number {
  const at = left.findIndex((n, i) => n !== right[i]);
  return at === -1 ? 0 : left[at] - right[at];
}

/**
 * The newest installed kernel OF THE RUNNING FLAVOUR, from the names in `/boot`. `vmlinuz`, `vmlinuz.old` and anything that is not
 * `vmlinuz-<release>` are not kernels here.
 * @param bootEntries the names in `/boot`
 * @param flavour the flavour of the running kernel
 */
function newestInstalled(bootEntries: string[], flavour: string): string | null {
  const releases = bootEntries.filter((n) => n.startsWith("vmlinuz-")).map((n) => n.slice("vmlinuz-".length))
    .map((release) => ({ release, parsed: parseRelease(release) }))
    .filter(({ parsed }) => parsed !== null && parsed.flavour === flavour);
  if (releases.length === 0) return null;
  return releases.reduce((best, next) => (compareNums(next.parsed?.nums ?? [], best.parsed?.nums ?? []) > 0 ? next : best)).release;
}

/**
 * THE READ-BACK FINDING. A refused /proc/uptime read is `NOT READ` rather than an exception, since `host:check` must not crash on it, and it is
 * raised only while a record with no read-back exists: with none, there is nothing the boot time could make owed.
 * @param record the record of the last reboot, or null
 * @param bootedAt when this boot happened, in ms
 */
function readBackFindings(record: RebootRecord | null, bootedAt: () => number): Finding[] {
  if (record === null || record.readBackAt !== undefined) return [];
  let booted;
  try { booted = bootedAt(); } catch (cause) {
    return [{ unit: "kernel", problem: "NOT READ", detail: `the boot time could not be read (${describe(cause)}), so whether the reboot recorded at ${new Date(record.at).toISOString()} has been read back is not known.` }];
  }
  if (!readBackOwed(record, booted)) return [];
  return [{ unit: "kernel", problem: "REBOOT NOT READ BACK",
    detail: `the host rebooted at ${new Date(record.at).toISOString()} (${record.from} to ${record.to}) and nothing has posted the reading yet: \`node src/host-kernel.ts --read-back\`.` }];
}

/** @returns when this boot happened, in ms */
function realBootedAt(): number { return Date.now() - Number(readFileSync("/proc/uptime", "utf8").split(" ")[0]) * 1000; }

export type RebootDeps = DrainDeps & { uname: () => string, bootEntries: () => string[], store: RecordStore, host: () => RebootHost, row?: number };
export type RebootResult = StillStopped & { outcome: "not-needed" | "not-read" | "refused-loop" | "timer-not-stopped" | "starts-not-held" | "deferred" | "reboot-failed" | "rebooted", reading?: KernelReading, finding?: Finding, held?: string[], error?: string };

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
  const row = valueOf(flags, "--row");
  const self = valueOf(flags, "--self");
  if (flags.includes("--hang-conf")) {
    if (flags.some((f) => f !== "--hang-conf")) { process.stderr.write("node src/host-kernel.ts: --hang-conf only prints the file text; run it alone.\n"); process.exitCode = 1; return undefined; }
    process.stdout.write(HANG_CONF);
    return undefined;
  }
  if (flags.includes("--read-back")) return readBackMain();
  if (!flags.includes("--reboot")) {
    const notes = kernelNotes();
    process.stdout.write(notes.length === 0 ? "kernel: the running kernel is the newest installed.\n" : notes.map((n) => `kernel: ${n.problem}\n`).join(""));
    return undefined;
  }
  const result = await drainedReboot({ run: realRun, uname: realUname, bootEntries: realBootEntries, agents: () => readAgents(), store: recordStore(),
    now: Date.now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), ignoreSeats: self === undefined ? [] : [self],
    host: liveRebootHost, ticketHolds: (ignored) => ticketHolds(LIVE_TICKET_READS, ignored),
    hold: rebootHoldStore({ stateDir: () => hostSettings()?.stateDir ?? null, bootId: readBootId }),
    ...row === undefined ? {} : { row: Number(row) } });
  process.stdout.write(`${rebootReport(result)}\n`);
  if (!["not-needed", "deferred", "rebooted"].includes(result.outcome)) process.exitCode = 1;
  return undefined;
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
 */
function realRun(argv: string[]): string {
  const [command, ...args] = argv;
  return execFileSync(command, args, { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * @param result the outcome of the reboot
 * @returns what the caller says aloud, including a deferral
 */
export function rebootReport(result: RebootResult): string {
  const reading = result.reading;
  switch (result.outcome) {
    case "not-needed": return `kernel: ${reading?.running} is the newest installed; no reboot.`;
    case "not-read": return `kernel: NOT READ -- ${reading?.why ?? result.error}; no reboot.`;
    case "refused-loop": return `kernel: reboot REFUSED. ${result.finding?.detail}`;
    case "timer-not-stopped": return `kernel: no reboot; the tick timer could not be stopped (${result.error}), so nothing was drained.`;
    case "starts-not-held": return `kernel: no reboot; the board's starts could not be held (${result.error}), so nothing was drained.${notPutBack(result)}`;
    case "deferred": return `kernel: reboot DEFERRED${putBackWords(result)}. Held by: ${result.held?.join("; ")}.${notPutBack(result)}`;
    case "reboot-failed": return `kernel: \`${REBOOT_ARGV.join(" ")}\` failed (${result.error}); the record is put back${putBackWords(result)}.${notPutBack(result)}`;
    default: return `kernel: rebooting from ${reading?.running} to ${reading?.installed}${untilBoot(result.host)}.`;
  }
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
  deps.store.write({ at: deps.now(), from: String(reading.running), to: String(reading.installed), ...deps.row === undefined ? {} : { row: deps.row } });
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
