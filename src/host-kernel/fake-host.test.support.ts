/**
 * The fixture hosts the host-kernel tests share: a host's files as the reads see them, a host to reboot that records its calls, and the source text the guards read. Every host here is a fixture.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { after } from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HANG_CONF, HANG_CONF_PATH, HANG_SETTINGS, PSTORE_ROOT, kernelNotes, rebootUnits, type HostReads, type RebootHost } from "../host-kernel.ts";
import { trackedTopLevelDirs } from "../specs/region-paths.ts";
import { ticketHolds, type TicketReads } from "../install/ticket-drain.ts";
import { emptyQueue } from "../ticket-mode/queue-store/queue.ts";
import type { Queue } from "../ticket-mode/queue/queue-entries-and-outcomes.ts";

/** The text of the module, of its reboot record and of the hang-settings code it re-exports: the source-scanning guards cover all three, since the record's writes are in the second and the privileged command texts and the file's path in the third. */
export const hostKernelSource = (): string => ["../host-kernel.ts", "./reboot-record.ts", "../host/hang-settings.ts"].map((file) => readFileSync(new URL(file, import.meta.url), "utf8")).join("\n");

export const NOW = Date.parse("2026-10-08T12:00:00Z");
export const HOUR = 3_600_000;
export const BOOT = ["vmlinuz", "vmlinuz.old", "vmlinuz-7.0.0-34-generic", "vmlinuz-7.0.0-38-generic", "config-7.0.0-38-generic", "initrd.img-7.0.0-38-generic"];
export function scratchDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "host-kernel-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export const KDUMP = "/sys/kernel/kexec_crash_loaded";
export const RECORD = `${PSTORE_ROOT}/1792941657/001/dmesg.txt`;

/**
 * A host's files as `readFile` and `listDir` see them, held in a map: a string is a file's text, an Error is what a read of it throws. A directory is any prefix of a path, and
 * one nothing lies under throws ENOENT. The default is a CLEAN host: the file as {@link HANG_CONF} prints it, the live values equal to it, kdump loaded, a record this user can read.
 * @param [over] a path set to null is removed
 */
export function cleanHost(over: Record<string, string | Error | null> = {}): HostReads {
  const files = hostFiles(over);
  return {
    readFile: (path) => readHostFile(files, path),
    listDir: (path) => listHostDir(files, path),
  };
}

function hostFiles(over: Record<string, string | Error | null>): Map<string, string | Error> {
  const files = new Map<string, string | Error>([[HANG_CONF_PATH, HANG_CONF], [KDUMP, "1\n"], [RECORD, "Panic#1 Part1"],
    ...HANG_SETTINGS.map(({ key, value }): [string, string] => [`/proc/sys/kernel/${key}`, `${value}\n`])]);
  for (const [path, content] of Object.entries(over)) {
    if (content === null) files.delete(path);
    else files.set(path, content);
  }
  return files;
}

function readHostFile(files: Map<string, string | Error>, path: string): string {
  const content = files.get(path);
  if (content === undefined) throw errnoOf("ENOENT", path);
  if (content instanceof Error) throw content;
  return content;
}

function listHostDir(files: Map<string, string | Error>, path: string): string[] {
  const refused = files.get(path);
  if (refused instanceof Error) throw refused;
  const below = [...files.keys()].filter((p) => p.startsWith(`${path}/`)).map((p) => p.slice(path.length + 1).split("/")[0]);
  if (below.length === 0) throw errnoOf("ENOENT", path);
  return [...new Set(below)];
}

function errnoOf(code: string, path: string) {
  return Object.assign(new Error(`${code}: ${path}`), { code, path });
}

export const refusal = (path: string) => Object.assign(new Error(`EACCES: permission denied, open '${path}'`), { code: "EACCES", path });

/**
 * @param running the kernel release the host runs
 * @param boot the file names in /boot
 */
export const notesFor = (running: string, boot: string[] = BOOT) => kernelNotes({ uname: () => `${running}\n`, bootEntries: () => boot });

export const PREFIX = "a11ign-";
export const { tickTimer: TICK_TIMER, rebootService: REBOOT_SERVICE } = rebootUnits(PREFIX);
export const ORG: RebootHost = { prefix: PREFIX, mode: "org", servesTickets: false };
export const TICKETS: RebootHost = { prefix: "atomaut-", mode: "tickets", servesTickets: true };
export const liveQueue = (...keys: string[]): Queue => ({ ...emptyQueue(3), entries: keys.map((key) => ({ ticket: { key }, phase: "running" })) }) as unknown as Queue;
export const idleReads = (over: Partial<TicketReads> = {}): TicketReads => ({ queue: () => emptyQueue(3), agents: () => [], ...over });

/**
 * A host to reboot: `run` RECORDS every argv (and answers the host-job listing from `jobs`), `agents` is the seat listing, the clock moves only when `sleep` is called.
 * @param [over] the host's settings, each one optional
 * @param over.running the kernel release the host runs
 * @param over.boot the file names in /boot
 * @param over.agents the seat listing, or a function that returns it
 * @param over.jobs the host-job listing `systemctl list-units` answers
 * @param over.record the stored record of the last reboot
 * @param over.failReboot whether the privileged reboot is refused
 * @param over.failStop whether stopping the timer is refused
 * @param over.unreadableRecord whether the stored record cannot be read
 * @param over.ignoreSeats the seats the drain does not wait for
 * @param over.facts the host's prefix, mode and whether it serves tickets
 * @param over.tickets what the board's queue and the tickets session answer
 * @param over.failHold whether the hold on the board's starts cannot be written
 */
export function host(over: {
    running?: string; boot?: string[]; agents?: ReturnType<typeof import("../agents/herdr-agents.ts").readAgents> | (() => ReturnType<typeof import("../agents/herdr-agents.ts").readAgents>);
    jobs?: string; record?: any; failReboot?: boolean; failStop?: boolean; unreadableRecord?: boolean; ignoreSeats?: string[];
    facts?: RebootHost | (() => RebootHost); tickets?: TicketReads; failHold?: boolean;
} = {}) {
  const rig = hostRig(over);
  return { ...rig, deps: { ...hostReads(over), ...hostActs(over, rig) } };
}

type HostClock = { t: number; advance: (ms: number) => void };
type HostStored = { record: any; writes: any[]; write: (record: any) => void };
type HostRig = { calls: string[][]; clock: HostClock; stored: HostStored; holds: string[] };
type HostOver = NonNullable<Parameters<typeof host>[0]>;

function hostRig(over: HostOver): HostRig {
  return { calls: [], clock: hostClock(), stored: hostStored(over), holds: [] };
}

function hostClock(): HostClock {
  const clock: HostClock = {
    t: NOW,
    advance: (ms) => {
      clock.t += ms;
    },
  };
  return clock;
}

function hostStored(over: HostOver): HostStored {
  const stored: HostStored = {
    record: over.record ?? null,
    writes: [],
    write: (record) => {
      stored.writes.push(record);
      stored.record = record;
    },
  };
  return stored;
}

function hostReads(over: HostOver) {
  const idle = [{ label: "ceo", status: "idle" }, { label: "worker-1", status: "done" }, { label: "pm", status: "blocked" }];
  const agents = "agents" in over ? over.agents : idle;
  const facts = over.facts ?? ORG;
  return {
    host: typeof facts === "function" ? facts : () => facts,
    ticketHolds: (ignored: readonly string[]) => ticketHolds(over.tickets ?? idleReads(), ignored),
    uname: () => over.running ?? "7.0.0-34-generic",
    bootEntries: () => over.boot ?? BOOT,
    agents: typeof agents === "function" ? agents : () => agents,
  };
}

function hostActs(over: HostOver, rig: HostRig) {
  return {
    hold: hostHold(over, rig.holds),
    run: hostRun(over, rig.calls),
    store: hostStore(over, rig),
    now: () => rig.clock.t,
    sleep: async (ms: number) => {
      rig.clock.advance(ms);
    },
    ...over.ignoreSeats === undefined ? {} : { ignoreSeats: over.ignoreSeats },
  };
}

function hostStore(over: HostOver, rig: HostRig) {
  return {
    read: () => {
      if (over.unreadableRecord) throw new Error("kernel-reboot.json is not JSON");
      return rig.stored.record;
    },
    write: rig.stored.write,
  };
}

function hostHold(over: HostOver, holds: string[]) {
  return {
    write: (since: number, until: number) => {
      if (over.failHold) throw new Error("EROFS");
      holds.push(`held ${since - NOW}..${until - NOW}`);
    },
    clear: () => {
      holds.push("released");
    },
  };
}

function hostRun(over: HostOver, calls: string[][]) {
  return (argv: string[]) => {
    calls.push(argv);
    if (argv.join(" ") === `systemctl --user stop ${TICK_TIMER}` && over.failStop) throw new Error("stop refused");
    if (argv[0] === "sudo" && over.failReboot) throw new Error("a password is required");
    return argv[2] === "list-units" ? (over.jobs ?? "") : "";
  };
}

export const sudoCalls = (calls: string[][]) => calls.filter((argv) => argv[0] === "sudo");
export const timerCalls = (calls: string[][], verb: any) => calls.filter((argv) => argv[2] === verb && argv[3] === TICK_TIMER);

/** These subtests assert the `a11ign-kernel-reboot` names, which only a11ign's unit prefix ships; the fixture's prefix is `fixture-`, so they are skipped there. */
export const SKIP_FIXTURE = trackedTopLevelDirs().includes("packages") ? false
  : "the fixture's units.prefix is fixture-, so the shipped pair is fixture-kernel-reboot.*: these subtests assert the a11ign-kernel-reboot.* names that only a11ign's prefix ships";
