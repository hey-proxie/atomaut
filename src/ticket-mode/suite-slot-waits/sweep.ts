// @ts-check
/**
 * The suite-slots source of the board's signals (HEY-244). On 2026-12-21 four runs waited 2 to 5 hours for a suite slot that the finished run HEY-227 still held, and the only item `needs_attention` had was the waiter's own declared
 * `until`. When a run has waited more than {@link LONG_WAIT_MS} for a slot, this source writes one `long-wait` signal for EACH RUN THAT HOLDS A SLOT, keyed to the holder, because the holder is what can be acted on: the reason says
 * whether it is finished, running or parked, and who waits on it.
 *
 * The waiters are read from the `waiting-<pid>` records the waiting runs keep in the slot directory (`suite-slot-record.ts`); the holders from the locked slots and what the holder recorded in its lock file. A slot counts as held only
 * while the kernel's lock is held, so a record of a holder that has gone is no holder. The `long-wait` item of a declared `until` (`mcp/attention/long-wait.ts`) stays as it is.
 */
import { holdersIn, waitersIn } from "../../suite-slots/suite-slot-record.ts";
import type { Holder, Waiting } from "../../suite-slots/suite-slot-record.types.ts";
import { SLOT_COUNT, slotDirectory } from "../../suite-slots/suite-slots.ts";
import { isWaitingOnPerson } from "../board-view/person-wait.ts";
import { runStatus } from "../board-view/pull-status-and-notes.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

const MS_PER_MINUTE = 60_000;
/** How long a run may wait for a slot before its holder is raised: 30 minutes. */
export const LONG_WAIT_MS = 30 * MS_PER_MINUTE;
const COMMAND_LIMIT = 40;
/** The prefix `labelWithTicket` gives a run's label, with the ticket captured. */
const TICKET_LABEL = /^ticket (\S+) · /;
const NO_TICKET_LABEL = /^no ticket · /;

/** What the sweep reads: who waits and who holds, from the slot directory (a test gives its own). */
export type SlotReads = Readonly<{ waiters: () => readonly Waiting[]; holders: () => readonly Holder[] }>;

/** The reads of the host's own slot directory. */
export const liveSlotReads = (): SlotReads => {
  const dir = slotDirectory();
  return { waiters: () => waitersIn(dir), holders: () => holdersIn(dir, SLOT_COUNT) };
};

/** Where a holder's run stands on the board. A run that is not on the board is `finished`: no run of it is at work. */
export type HolderState = "running" | "finished" | "parked";

/**
 * Write the `long-wait` signals of the slot waits of `ctx`'s board. Nothing is written while nothing is, and was not, listed. A read that fails THROWS, which `syncBoardSignals` logs, and the last list stands.
 * @param ctx the board
 * @param reads who waits and who holds
 */
export function syncSuiteSlotWaits(ctx: PoolContext, reads: SlotReads = liveSlotReads()): void {
  const { stateDir } = ctx.settings;
  const written = slotWaitSignals({ waiters: reads.waiters(), holders: reads.holders(), entries: ctx.store.get().entries, now: ctx.now() });
  const last = loadSignals(stateDir).filter(({ kind, target }) => kind === "long-wait" && target?.startsWith(TARGET_PREFIX) === true);
  if (written.length > 0 || last.length > 0) setSignals(stateDir, "suite-slots", written);
}

/** The target of every signal of this source: what a source that dedupes on it matches. */
const TARGET_PREFIX = "suite-slot:";

/** What the signals are made of: who waits, who holds, the board's runs and the time. */
export type SlotWaits = Readonly<{ waiters: readonly Waiting[]; holders: readonly Holder[]; entries: readonly Entry[]; now: number }>;

/**
 * One signal for each run that holds a slot while a run has waited more than {@link LONG_WAIT_MS} for one; none otherwise. PURE.
 * @param waits what the signals are made of
 */
export function slotWaitSignals(waits: SlotWaits): BoardSignal[] {
  const long = waits.waiters.filter(({ began }) => waits.now - began > LONG_WAIT_MS);
  if (long.length === 0) return [];
  const since = Math.min(...long.map(({ began }) => began));
  return holdingRuns(waits.holders).map((run) => signalOf(run, { long, entries: waits.entries, now: waits.now, since }));
}

/** A run that holds slots: its ticket (null for a person's shell), its process, its slots and what it runs. */
type HoldingRun = Readonly<{ ticket: string | null; pid: number | null; slots: readonly number[]; command: string }>;

/** The holders of `holders`, one for each ticket, and one for each process that has none. PURE. */
function holdingRuns(holders: readonly Holder[]): HoldingRun[] {
  const runs = new Map<string, HoldingRun>();
  for (const holder of holders) addHolder(runs, holder);
  return [...runs.values()];
}

/** Add the slot of `holder` to the run of `runs` that it belongs to: its ticket's, or else its process's. */
function addHolder(runs: Map<string, HoldingRun>, holder: Holder): void {
  const ticket = ticketOf(holder.label);
  const id = ticket ?? `pid:${holder.pid ?? `slot-${holder.slot}`}`;
  const before = runs.get(id);
  runs.set(id, { ticket, pid: before?.pid ?? holder.pid, slots: [...(before?.slots ?? []), holder.slot], command: before?.command ?? commandOf(holder.label) });
}

/** The ticket the `label` of a run names (`ticket HEY-227 · …`), or null for `no ticket · …` and for a label of no known shape. PURE. */
const ticketOf = (label: string): string | null => TICKET_LABEL.exec(label)?.[1] ?? null;

/** What the `label` of a run says is run: the part after the ticket, cut at the working directory. PURE. */
const commandOf = (label: string): string => label.replace(TICKET_LABEL, "").replace(NO_TICKET_LABEL, "").split(" (")[0].slice(0, COMMAND_LIMIT).trim();

/** What the signal of one holding run is made of: the waiters over the limit, the board's runs, the time and when the oldest wait began. */
type Reading = Readonly<{ long: readonly Waiting[]; entries: readonly Entry[]; now: number; since: number }>;

/**
 * The signal for `run`, which holds slots while the waiters of `reading` wait. PURE.
 * @param run the holding run
 * @param reading the waits and the board's runs
 */
function signalOf(run: HoldingRun, reading: Reading): BoardSignal {
  const state = run.ticket === null ? null : stateOf(run.ticket, reading.entries);
  const slots = run.slots.length === 1 ? `suite slot ${run.slots[0]}` : `suite slots ${run.slots.join(" and ")}`;
  const who = run.ticket ?? `a process outside the board (pid ${run.pid ?? "unknown"})`;
  const command = run.command === "" ? "" : ` (${run.command})`;
  const verb = state === null ? "holds" : `is ${state} ${state === "running" ? "and holds" : "but still holds"}`;
  const [first, ...rest] = reading.long;
  const waiting = [`${waiterName(first)} has waited ${minutesOf(first, reading.now)} min for a slot`, ...rest.map((waiter) => `${waiterName(waiter)} ${minutesOf(waiter, reading.now)} min`)];
  return { kind: "long-wait", key: run.ticket, reason: `${who} ${verb} ${slots}${command}; ${waiting.join(", ")}`, since: reading.since, target: `${TARGET_PREFIX}${run.ticket ?? `pid-${run.pid ?? "unknown"}`}`, act: actOf(run, state) };
}

/** The ticket of `waiter`'s run, or its pid for a run with none. PURE. */
const waiterName = (waiter: Waiting): string => ticketOf(waiter.label) ?? `pid ${waiter.pid}`;

/** How many whole minutes `waiter` has waited at `now`. PURE. */
const minutesOf = (waiter: Waiting, now: number): number => Math.floor((now - waiter.began) / MS_PER_MINUTE);

/**
 * Where the run of `ticket` stands on the board, given its `entries`: parked when it waits on a person (or its card reads Needs you), finished when its run is, or is not there; else running. PURE.
 */
function stateOf(ticket: string, entries: readonly Entry[]): HolderState {
  const entry = entries.find((each) => each.ticket.key === ticket);
  if (entry === undefined) return "finished";
  if (isWaitingOnPerson(entry) || runStatus(entry, [...entries]) === "needs-you") return "parked";
  return entry.phase === "finished" ? "finished" : "running";
}

/** What to do about the holder `run` in `state`: the board ends a finished run's processes itself; a run at work is read in its pane; a parked run is answered or dismissed. PURE. */
function actOf(run: HoldingRun, state: HolderState | null): string {
  if (state === null || run.ticket === null) return `no board action: a person's shell holds it; read pid ${run.pid ?? "unknown"} and end it if it is finished`;
  if (state === "finished") return `the board ends a finished run's processes within a few minutes; if this item stays, read the board's log for a refused stop of ${run.ticket}'s scope`;
  if (state === "running") return `pane(key: "${run.ticket}") shows the run; a run is ended at 60 minutes in a slot by itself`;
  return `answer ${run.ticket}'s run or dismiss it: it is parked for a person and holds the slot`;
}
