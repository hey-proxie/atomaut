// @ts-check
/**
 * `needs_attention`'s short-run-waiting item (HEY-284): a new-ticket, check, publish or deciding run queued for more than {@link SHORT_RUN_WAIT_MINUTES} minutes; and why a short run waits, which `board_status` says too. PURE.
 */
import type { HostRead } from "../../ticket-mode/board-routes/host-route.ts";
import { DUE_AFTER_MS, PAUSED_HOLD } from "../../ticket-mode/short-run-turn/turn.ts";
import type { ShortRunTurn } from "../../ticket-mode/short-run-turn/turn.types.ts";
import { agoWords, oneLine } from "../cap.ts";
import type { HealthRead, QueueRead } from "../board-reads.ts";
import type { AttentionItem } from "../needs-attention.ts";

/** How long a short run may be queued before it is listed. */
export const SHORT_RUN_WAIT_MINUTES = 20;
const MINUTE_MS = 60_000;

/** One item for each short run of `queue` queued for more than {@link SHORT_RUN_WAIT_MINUTES} minutes at `now`, with why as far as `queue` and `health` say: the host's memory and CPU are not among this list's reads. PURE. */
export function shortRunWaitingItems(queue: QueueRead, health: HealthRead | null, now: number): AttentionItem[] {
  const free = freeSlotsOf(queue, health);
  return (queue.shortRuns ?? []).filter(({ queuedAt }) => now - queuedAt > SHORT_RUN_WAIT_MINUTES * MINUTE_MS).map((run) => {
    const reason = shortRunReason(run, { queue, free, whenFree: "it waits to start" });
    return { kind: "short-run-waiting", key: run.key ?? null, since: run.queuedAt, reason: `${run.name} has waited ${Math.round((now - run.queuedAt) / MINUTE_MS)} min: ${reason}`,
      act: run.hold === PAUSED_HOLD ? "unpause()" : "no board action: board_status gives the reason in full" };
  });
}

/** What a short run's wait is read against: the queue, the slots free, why the host read says it does not fit when it does, and the words for a run that waits with a slot free. */
type WaitReading = Readonly<{ queue: QueueRead; free: number; hostWait?: string; whenFree: string }>;

/**
 * Why the queued short run `run` waits on `queue` with `free` slots, the first that applies: what holds it; for a deciding round, the failing preflight; that the host cannot take it (`hostWait`); that no slot is free, and how it stands for the next one; else
 * `whenFree`. PURE.
 */
export function shortRunReason(run: ShortRunTurn, { queue, free, hostWait, whenFree }: WaitReading): string {
  if (run.hold !== null) return run.hold;
  if (run.kind === "decide" && queue.held) return `the host's preflight ${queue.held.name} does not pass (${queue.held.reason})`;
  if (hostWait !== undefined) return hostWait;
  return free > 0 ? whenFree : slotWords(run, queue.shortRuns ?? []);
}

/** The free slots of `queue`: the figure `health` serves, else the slots no live run holds. PURE. */
function freeSlotsOf(queue: QueueRead, health: HealthRead | null): number {
  const live = queue.live?.length ?? queue.entries.filter(({ phase }) => phase === "starting" || phase === "running").length;
  return health?.figures?.runs.freeSlots ?? Math.max(0, queue.max - live);
}

/** How `run`, one of the queued short `runs`, stands for the next slot of a full board. PURE. */
function slotWords(run: ShortRunTurn, runs: readonly ShortRunTurn[]): string {
  if (!run.due) return `no slot is free, and ready ticket runs may go first until it has waited ${DUE_AFTER_MS / MINUTE_MS} minutes`;
  const ahead = runs.slice(0, runs.findIndex(({ name }) => name === run.name)).filter(({ due }) => due).length;
  return ahead === 0 ? "next for a free slot" : `${ahead} short run${ahead === 1 ? " goes" : "s go"} before it for a free slot`;
}

/**
 * `board_status`'s lines for the queued short runs of `queue` at `now`, each with how long it has waited and why, under their heading; none when no short run is queued or the board is older than `shortRuns`. `health` gives the
 * free slots and `host` why a run does not fit, each null when unread. PURE.
 */
export function shortRunLines(queue: QueueRead, { health, host }: Readonly<{ health: HealthRead | null; host: HostRead | null }>, now: number): string[] {
  const runs = queue.shortRuns ?? [];
  if (runs.length === 0) return [];
  const free = freeSlotsOf(queue, health);
  const lines = runs.map((run) => {
    const hostWait = host?.pressure?.held.find((held) => held.run === heldAs(run))?.reason;
    const forTicket = run.key === undefined || run.kind === "decide" ? "" : ` for ${run.key}`;
    const reason = shortRunReason(run, { queue, free, hostWait, whenFree: "waits for the board's next pass" });
    return `  ${run.name}: queued ${agoWords(run.queuedAt, now)} ago${forTicket}; ${oneLine(reason, 160)}`;
  });
  return ["Short runs queued, and why each waits:", ...lines];
}

/** What the host read names the wait of `run` by: a deciding round's by its ticket, as every ticket run's, another short run's by the run's name. PURE. */
const heldAs = (run: ShortRunTurn): string | undefined => (run.kind === "decide" ? run.key : run.name);
