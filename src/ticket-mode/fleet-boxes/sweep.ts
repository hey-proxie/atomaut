// @ts-check
/**
 * The fleet-boxes source of the board's signals (HEY-209). Every {@link READ_EVERY_MS}, at a tracker refresh, it reads the control plane's box record through the fleet client (`tickets.fleetCommand` followed by `status --json`) and writes
 * one `needs-you` signal for each box the record lists: off the network (the action is power/network) or ready but off the fleet's build (the action is converge). Each good read replaces the whole list, so a box the record no longer
 * lists is no longer listed. A read that fails writes nothing, so the last good list stands; reads that keep failing for {@link FAILING_FOR_MS} add one signal about the read itself, since a silent failed read is the silence this ends.
 */
import { type BoardSignal, loadSignals, setSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { type BoxAlert, boxRecordOf } from "./record.ts";
import { FleetClientAbsent, fleetStatusVia } from "./read.ts";

const MS_PER_HOUR = 60 * 60 * 1000;
/** How often the record is read. */
export const READ_EVERY_MS = MS_PER_HOUR;
/** How long reads may fail before the failure is itself listed. */
export const FAILING_FOR_MS = 24 * MS_PER_HOUR;
/** The target of the signal about the read itself. */
export const RECORD_TARGET = "fleet-box:record";

const HOURS_AS_DAYS_FROM = 48;
const HOURS_PER_DAY = 24;

/** What the sweep reads through: the text `fleet status --json` prints (it THROWS when the client fails, and with {@link FleetClientAbsent} when this host has none), and where a line is said. A test gives its own. */
export type FleetBoxReads = Readonly<{ fleetStatus: () => Promise<string>; say: (line: string) => void }>;

/** What a board remembers between refreshes, in memory (a restarted board reads at its first refresh): when its record was last read, since when reads have failed, whether a read is under way, and whether the absence of a client was said. */
class BoardMemory {
  private lastRead: number | undefined;
  private lastGood: number | undefined;
  private running = false;
  private absentSaid = false;
  private readonly startedAt: number;

  constructor(startedAt: number) {
    this.startedAt = startedAt;
  }

  /** Whether a read starts at `at`: none is under way and the last one began an hour ago or more. A read that starts is marked as under way. */
  begin(at: number): boolean {
    const due = this.lastRead === undefined || at - this.lastRead >= READ_EVERY_MS;
    if (this.running || !due) return false;
    this.running = true;
    return true;
  }

  /** The read that began at `at` is over. */
  end(at: number): void {
    this.lastRead = at;
    this.running = false;
  }

  /** A read at `at` listed the record. */
  succeeded(at: number): void {
    this.lastGood = at;
  }

  /** Since when reads have failed: the last good read, or the board's start when it has none. */
  failingSince(): number {
    return this.lastGood ?? this.startedAt;
  }

  /** Whether the absence of a client is yet to be said; it is said once per board start. */
  firstAbsence(): boolean {
    const first = !this.absentSaid;
    this.absentSaid = true;
    return first;
  }
}

const memories = new WeakMap<PoolContext, BoardMemory>();

/** The memory of `ctx`'s board, begun at `at` when it has none. */
const memoryOf = (ctx: PoolContext, at: number): BoardMemory => {
  const held = memories.get(ctx) ?? new BoardMemory(at);
  memories.set(ctx, held);
  return held;
};

/** What one read is made with: the board, the reads, the board's memory, and the time the read began. */
type Read = Readonly<{ ctx: PoolContext; reads: FleetBoxReads; memory: BoardMemory; at: number }>;

/** What the client answered: the text it printed, that this host has no client, or why the read failed. */
type Answer = Readonly<{ text: string } | { absent: true } | { why: string }>;

/** Write the fleet-boxes signals of `ctx`'s board when a read is due and none is under way, from the client and the log `reads` gives (the real ones by default). */
export async function syncFleetBoxes(ctx: PoolContext, reads: FleetBoxReads = { fleetStatus: fleetStatusVia({ command: ctx.settings.fleetCommand }), say: log }): Promise<void> {
  const at = ctx.now();
  const memory = memoryOf(ctx, at);
  if (memory.begin(at)) await apply({ ctx, reads, memory, at }).finally(() => memory.end(at));
}

/** One read of the record for `read`: what the client answered is listed, or said as a failure, or as the absence of a client. */
async function apply(read: Read): Promise<void> {
  const answer = await answerOf(read.reads);
  if ("absent" in answer) return sayAbsence(read);
  if ("why" in answer) return failed(read, answer.why);
  return listed(read, answer.text);
}

/** What `reads`' client answers: never throws. */
async function answerOf(reads: FleetBoxReads): Promise<Answer> {
  try {
    return { text: await reads.fleetStatus() };
  } catch (error) {
    return error instanceof FleetClientAbsent ? { absent: true } : { why: messageOf(error) };
  }
}

/** Clear what `ctx`'s board listed of the fleet, if anything, since a host with no client has no fleet, and say through `reads`, the first time since the board of `memory` started, that it has none; it fails nothing. */
function sayAbsence({ ctx, reads, memory }: Read): void {
  const { stateDir } = ctx.settings;
  if (loadSignals(stateDir).some(({ target }) => target?.startsWith("fleet-box:") === true)) setSignals(stateDir, "fleet-boxes", []);
  if (memory.firstAbsence()) reads.say("fleet boxes: this host has no fleet client, so no box is listed");
}

/** Replace the list with the boxes `text` holds, or fail the read of `read` when it holds no record. */
function listed(read: Read, text: string): void {
  const record = boxRecordOf(text);
  if (record === "not-json") return failed(read, "the fleet's status printed no JSON");
  if (record === "no-box-alerts") return failed(read, "the fleet's status has no boxAlerts list");
  if (record.skipped.length > 0) read.reads.say(`fleet boxes: left out ${record.skipped.length} malformed entries of the record: ${record.skipped.join(", ")}`);
  read.memory.succeeded(read.at);
  setSignals(read.ctx.settings.stateDir, "fleet-boxes", signalsOf(record.alerts, read.at));
}

/** A read of `read` that failed for `why`: the last good list stands, said in the log, and once reads have failed for {@link FAILING_FOR_MS} the list holds one more signal about the read itself. */
function failed(read: Read, why: string): void {
  read.reads.say(`fleet boxes: ${why}; what was listed stands until the next read`);
  const since = read.memory.failingSince();
  if (read.at - since < FAILING_FOR_MS) return;
  const { stateDir } = read.ctx.settings;
  const boxes = loadSignals(stateDir).filter(({ target }) => target?.startsWith("fleet-box:") === true && target !== RECORD_TARGET);
  setSignals(stateDir, "fleet-boxes", [...boxes, recordSignal(since, read.at, why)]);
}

const recordSignal = (failingSince: number, at: number, why: string): BoardSignal => ({
  kind: "needs-you", key: null, target: RECORD_TARGET, since: failingSince,
  reason: `the fleet's box record could not be read for ${spanOf(at - failingSince)}: ${why}`,
  act: "check tickets.fleetCommand and the control plane's access from this host; no fleet box can be listed until it reads",
});

/** `ms` as `<n> h` under 48 h, and `<d> d <h> h` from 48 h; a span below zero is 0 h. PURE. */
export function spanOf(ms: number): string {
  const hours = Math.max(0, Math.floor(ms / MS_PER_HOUR));
  return hours < HOURS_AS_DAYS_FROM ? `${hours} h` : `${Math.floor(hours / HOURS_PER_DAY)} d ${hours % HOURS_PER_DAY} h`;
}

/** One signal for each box of `alerts`, sorted by box name, as of `at`: a box listed under both conditions gets the network one, since an unreachable box cannot be converged, and under one condition twice the earliest start. PURE. */
export function signalsOf(alerts: readonly BoxAlert[], at: number): BoardSignal[] {
  const byBox = new Map<string, BoxAlert>();
  for (const alert of alerts) {
    const held = byBox.get(alert.box);
    if (held === undefined || outranks(alert, held)) byBox.set(alert.box, alert);
  }
  return [...byBox.values()].sort((a, b) => (a.box < b.box ? -1 : a.box > b.box ? 1 : 0)).map((alert) => signalOf(alert, at));
}

/** Whether `alert` is the one to keep over `held`, both of one box: the network condition first, then the earlier start. PURE. */
const outranks = (alert: BoxAlert, held: BoxAlert): boolean =>
  alert.condition === held.condition ? alert.since < held.since : alert.condition === "unreachable";

/** The signal of `alert`'s box as of `at`. A box another check than the build sweep listed is said in that check's words, since converging the build does not clear it. */
function signalOf(alert: BoxAlert, at: number): BoardSignal {
  const { box, condition, since, finding } = alert;
  const span = spanOf(at - since);
  const base = { kind: "needs-you", key: null, target: `fleet-box:${box}`, since } as const;
  if (condition === "unreachable") {
    return { ...base, reason: `fleet box ${box} has been off the network for ${span}`, act: `power/network: check that box ${box} is powered on and on the network (power, cable, switch port); this item closes at the first hourly read after the control plane reaches it again` };
  }
  if (finding !== undefined) {
    return { ...base, reason: `the control plane's ${finding.check} check has failed on ${box} for ${span}: ${finding.reason}`, act: `${finding.check}: fix what the check says of ${box}, or run the check again from the control plane; converging the build does not clear it; this item closes at the first hourly read after the check passes` };
  }
  return { ...base, reason: `fleet box ${box} has been ready but off the fleet's build for ${span}`, act: `converge: converge box ${box} onto the fleet's current build from the control plane; this item closes at the first hourly read after it is on the build` };
}
