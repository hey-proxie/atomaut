// @ts-check
/** Which tickets wait on another ticket or on something outside the board, and what holds the host's work back now (HEY-496). PURE. */
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import type { WaitingAsk } from "../jobserver/index.types.ts";
import { isWaitingForCores } from "../jobserver/waiting/waiting.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { runOf } from "../queue/queue-transitions.ts";
import { ticketWaits } from "../queue/rounds/queue-cap.ts";
import type { HoldReason } from "./figures.ts";
import type { QueuedHold, TicketWaitCounts } from "./figures.types.ts";
import type { EntryInWait } from "./ticket-waits.types.ts";

/** What `atomaut_bottleneck` says: the dashboard has words for each. */
export const BOTTLENECK = { nothing: 0, noWork: 1, cores: 2, slots: 3, tickets: 4, other: 5 } as const;

/** How long a command waits for cores before cores are named: a wait of a few seconds is normal. */
export const CORE_WAIT_MS = 60_000;

/** The reasons of a queued ticket that name a bottleneck, in the order they are asked. */
const REASON_CODES: readonly (readonly [HoldReason, number])[] = [
  ["slots", BOTTLENECK.slots],
  ["paused", BOTTLENECK.other],
  ["memory", BOTTLENECK.other],
  ["disk", BOTTLENECK.other],
  ["blocked", BOTTLENECK.tickets],
  ["other", BOTTLENECK.other],
];

/** What holds work back, by the queued tickets' `held` reasons and the asks `waits`, the first that applies. A run that waits for cores keeps its slot, so cores come first. PURE. */
export function bottleneck(held: readonly QueuedHold[], waits: readonly WaitingAsk[]): number {
  const reasons = new Set(held.map(({ reason }) => reason));
  const isShortOfCores = reasons.has("load") || waits.some((ask) => isWaitingForCores(ask) && ask.waitedMs >= CORE_WAIT_MS);
  if (isShortOfCores) return BOTTLENECK.cores;
  if (held.length === 0) return BOTTLENECK.noWork;
  return REASON_CODES.find(([reason]) => reasons.has(reason))?.[1] ?? BOTTLENECK.nothing;
}

/** How many tickets of `queue` wait on another ticket, the queued ones `blocked` among them, and how many of the rest have a run that waits on something outside the board. Each is counted once. PURE. */
export function countTicketWaits(queue: Queue, blocked: ReadonlySet<Entry>): TicketWaitCounts {
  const held = new Set(ticketWaits(queue).map(({ key }) => key));
  const onTickets = new Set(queue.entries.filter((entry) => blocked.has(entry) || held.has(entry.ticket.key) || isRunOnTicket(entry, queue)));
  const outside = queue.entries.filter((entry) => !onTickets.has(entry) && isRunWaiting(entry));
  return { onTickets: onTickets.size, outside: outside.length };
}

/** Whether `entry` is a run that sits in a wait. One on a dialog question is not: it is counted with the runs. */
const isRunWaiting = (entry: Entry): entry is EntryInWait => entry.phase === "running" && entry.working?.waiting === true && entry.waiting !== true;

/** Whether the run of `entry` waits on a ticket, or on a pull request of another run of `queue`: the tickets of one batch share theirs. */
function isRunOnTicket(entry: Entry, queue: Queue): boolean {
  if (!isRunWaiting(entry)) return false;
  const others = new Set(queue.entries.filter((other) => runOf(other) !== runOf(entry)).flatMap((other) => pullsOf(other).map(({ url }) => url)));
  return (entry.working.waits ?? []).some((wait) => wait.kind === "ticket" || (wait.kind === "pullRequest" && others.has(wait.url)));
}
