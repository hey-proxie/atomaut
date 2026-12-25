// @ts-check
/**
 * The memory the trace jobs take from the board's jobserver (HEY-249): the ingest and the pages publisher hold a lease of what they were measured to need, so the board counts them as it counts a run.
 *
 * THE NEED IS MEASURED. `trace.ts` writes its own peak at the end of a run, the largest per job per day, for {@link DAYS_KEPT} days. The daily maximum matters because a job is not the same size on every run.
 *
 * A JOB THAT DOES NOT FIT IS PUT OFF, not queued and not failed: its timer asks again, and a queued one would run into its unit's timeout. The connection holds the lease, so it ends with the process, even a killed one.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { totalmem } from "node:os";
import { dirname } from "node:path";
import { stateEntryPath } from "../host/host-config.ts";
import { attempt, messageOf } from "../lib/attempt.ts";
import { JOBS_ENV, RUN_ENV } from "../ticket-mode/jobserver/budget-args.ts";
import { LOCAL_LEASE, type Share, type ShareSeams, shareOf } from "../ticket-mode/jobserver/budget-share.ts";
import { BYTES_PER_GB, gigabytes } from "../ticket-mode/jobserver/budget.ts";
import { liveShareSeams } from "../ticket-mode/jobserver/share-seams.ts";
import { ticketStateDirOf } from "../ticket-mode/jobserver/ticket-state-dir.ts";

/** What is measured: the ingest, the process map, and one row's page. */
export type TraceJob = "ingest" | "map" | "row";

/** The leases, each with the jobs whose peaks size it: a publisher's batch renders one page at a time, so its need is the larger of the two. */
const LEASES = { "trace-ingest": ["ingest"], "trace-publish": ["map", "row"] } as const satisfies Record<string, readonly TraceJob[]>;

export type TraceLease = keyof typeof LEASES;

const DAYS_KEPT = 7;
const MS_PER_DAY = 86_400_000;
/** What a lease asks for with no history. The ingest reads only what is new; a publisher reads the whole store to draw its pages. */
const NO_HISTORY_BYTES: Record<TraceLease, number> = { "trace-ingest": BYTES_PER_GB, "trace-publish": 6 * BYTES_PER_GB };
/** The name of a job's peaks file, where it is not the job's: the ingest's peaks from before it had an index are many times what it takes now, and would size its lease for a week more. */
const PEAK_NAMES: Partial<Record<TraceJob, string>> = { ingest: "ingest-indexed" };
const LEAST_BYTES = BYTES_PER_GB;
const MARGIN = 1.2;
/** How much more than its lease a job the kernel killed is taken to need. */
const KILLED_MARGIN = 1.25;

/** The largest peak of each day of one job. */
type History = Record<string, number>;

/** What the lease is taken through: the jobserver, this process, the clock, the host's memory and the history's file. */
export type TraceShareDeps = Readonly<{ seams: ShareSeams; env: NodeJS.ProcessEnv; pid: number; now: () => number; totalBytes: number; file: string }>;

/** A lease held: give it back with `close`, and say with `killed` that the kernel killed the job it was for. */
export type Held = Readonly<{ close: () => void; killed: (job: TraceJob) => void }>;

export type PutOff = Readonly<{ putOff: string }>;

/** The file the measured peaks are named for: one per job beside it ({@link peakFileOf}), so the ingest and the publisher ending together cannot lose one of them. */
export const traceMemoryFile = (): string => stateEntryPath("trace-memory.json");

/** A lease of nothing, for a trace inside a `budget run`, whose own lease counts it. */
const COUNTED_OUTSIDE: Held = { close: () => {}, killed: () => {} };

/** Take the lease `name` through `deps`, or say why the job is put off. */
export async function leaseTrace(name: TraceLease, deps: TraceShareDeps = liveTraceShare()): Promise<Held | PutOff> {
  if (deps.env[RUN_ENV] !== undefined || deps.env[JOBS_ENV] !== undefined) return COUNTED_OUTSIDE;
  const memoryBytes = needOf(name, deps);
  const share = await shareOf(deps.seams, { pid: deps.pid, name, memoryBytes, single: true, wait: false });
  if ("refused" in share) return { putOff: share.refused };
  const short = await unfitLocally(share, memoryBytes, deps);
  if (short !== null) {
    share.close();
    return { putOff: short };
  }
  return { close: share.close, killed: (job) => recordPeak(job, memoryBytes * KILLED_MARGIN, { file: deps.file, now: deps.now() }) };
}

/** Why a `share` of a silent board does not hold `memoryBytes`, by the local estimate of `seams`, or null: a worker's command goes ahead on such a share, but a trace can wait for its timer. A host that cannot be read holds nothing back. */
async function unfitLocally(share: Share, memoryBytes: number, { seams }: TraceShareDeps): Promise<string | null> {
  if (share.lease !== LOCAL_LEASE) return null;
  const budget = await seams.local();
  if (budget.state === null || budget.memoryBytes >= memoryBytes) return null;
  return `board not answering, and the local estimate has ${gigabytes(budget.memoryBytes)} of the ${gigabytes(memoryBytes)} needed`;
}

/** This machine's jobserver, clock, memory and history, for this process with `env`. */
export function liveTraceShare(env: NodeJS.ProcessEnv = process.env): TraceShareDeps {
  return { seams: liveShareSeams(env, () => ticketStateDirOf(env)), env, pid: process.pid, now: Date.now, totalBytes: totalmem(), file: traceMemoryFile() };
}

/** What the lease `name` asks for: the largest peak of its jobs in `file` that is recent by `now`, with a margin, or a figure for no history; never more than half the `totalBytes` of the host, so it can always be given. */
export function needOf(name: TraceLease, { file, now, totalBytes }: Readonly<{ file: string; now: () => number; totalBytes: number }>): number {
  const peaks = LEASES[name].flatMap((job) => recent(readHistory(peakFileOf(file, job)), now()).map(([, bytes]) => bytes));
  const need = peaks.length === 0 ? NO_HISTORY_BYTES[name] : Math.max(LEAST_BYTES, Math.max(...peaks) * MARGIN);
  return Math.round(Math.min(need, totalBytes / 2));
}

/** Keep `bytes` as the peak of `job`, on the day of `now`, in `file` when it is the day's largest. A write that fails is said, and never fails the job that measured it. */
export function recordPeak(job: TraceJob, bytes: number, { file, now }: Readonly<{ file: string; now: number }>): void {
  const wrote = attempt(() => {
    const kept = peakFileOf(file, job);
    const days = Object.fromEntries(recent(readHistory(kept), now));
    const today = dayOf(now);
    days[today] = Math.max(days[today] ?? 0, Math.round(bytes));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${kept}.${process.pid}.tmp`, JSON.stringify(days));
    renameSync(`${kept}.${process.pid}.tmp`, kept);
  });
  if (!wrote.ok) process.stderr.write(`trace: its peak memory cannot be written: ${messageOf(wrote.error)}\n`);
}

/** The file of the peaks of `job`, beside `file` and named for both. PURE. */
export const peakFileOf = (file: string, job: TraceJob): string => file.replace(/\.json$/, `-${PEAK_NAMES[job] ?? job}.json`);

/** The history in `file`, or none for a file that is absent or unreadable: the need is then the one with no history, the safe side. */
function readHistory(file: string): History {
  const read = attempt(() => JSON.parse(readFileSync(file, "utf8")) as History | null);
  return read.ok && typeof read.value === "object" && read.value !== null ? read.value : {};
}

/** The days of `days` that are still kept at `now`, with their peaks. PURE. */
function recent(days: History, now: number): [string, number][] {
  const oldest = dayOf(now - (DAYS_KEPT - 1) * MS_PER_DAY);
  return Object.entries(days).filter(([day, bytes]) => day >= oldest && Number.isFinite(bytes));
}

const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);
