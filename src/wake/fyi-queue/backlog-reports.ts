/**
 * The backlog of the queue as the tick reports it: the stale-order lines, the per-session backlog lines with their advice, and whether a session has a workspace.
 */
import { HANDOFF_STALE_MS, staleHandoffs } from "../seat-reset.ts";
import { waitedFor } from "../../ticket-mode/seat-prompt/handoff-queue.ts";

/**
 * The stale-order lines a tick prints -- OVER WHAT IS STILL WAITING, not over what it read.
 *
 * `retired` is what this tick's deliveries carried, and subtracting it is the whole function. `main` used
 * to build these lines from the PRE-delivery list, so an order handed over seconds earlier was announced
 * as *"still not delivered"* -- and with a batch retiring dozens of ids at once that is dozens of false
 * statements per tick, in the one output an operator is meant to trust. Extracted so the subtraction is
 * pinned rather than living in a `main` no test can call.
 * @param handoffs the queued orders
 * @param retired the ids this tick's deliveries carried
 * @param now the time, in milliseconds
 */
export function staleReport(handoffs: readonly { id: string; session: string; queuedAt?: number; }[], retired: readonly string[], now: number = Date.now()): string[] {
  const gone = new Set(retired);
  return staleHandoffs(handoffs.filter((h) => !gone.has(h.id)), now)
    .map((h) => `STALE QUEUED ORDER ${h.id} -- written for "${h.session}" over `
      + `${Math.round(HANDOFF_STALE_MS / 3_600_000)}h ago and still not delivered. Nothing drops it; `
      + "check that session exists and is reachable.\n");
}

/**
 * The backlog as the tick says it. EMPTY FOR AN EMPTY QUEUE, which is half of what this is for.
 *
 * A REPORTER THAT ALWAYS PRINTS IS A REPORTER NOBODY READS, and it is also unfalsifiable: the row's own
 * Acceptance asks for the count and the oldest age AND for the control that a quiet queue says nothing,
 * because an emptiness assertion on its own passes against a function that never reports at all (this
 * repo's Assertions rule -- the positive control is `handoffBacklog`'s own non-empty case, pinned beside
 * it).
 *
 * A TARGET THAT DOES NOT EXIST IS NOT A TARGET THAT IS NEVER IDLE (#2459). Given the live `agents`, a row whose
 * session has no workspace says so, and the stalled-inbox warning -- true only of a session that EXISTS -- is
 * replaced by what is true of one that does not. Without `agents` (herdr did not answer) nothing is known
 * about any target, and the report reads as it always did.
 * @param backlog the backlog of each session, the worst first
 * @param agents the live agents, or null when herdr did not answer
 */
export function backlogReport(backlog: readonly {
        session: string; waiting: number; oldestMs: number; stale: number;
        decisions?: number;
    }[], agents: readonly { label: string; }[] | null = null): string[] {
  if (backlog.length === 0) return [];
  const lines = backlog.map((sessionBacklog) => backlogLine(sessionBacklog, agents));
  const worst = backlog[0];
  if (worst.stale === 0) return lines;
  lines.push(agents !== null && isAbsent(worst.session, agents) ? absentAdvice(worst) : stalledInboxAdvice(worst));
  return lines;
}

function backlogLine(sessionBacklog: { session: string; waiting: number; oldestMs: number; stale: number; decisions?: number; }, agents: readonly { label: string; }[] | null): string {
  return `QUEUE BACKLOG ${sessionBacklog.session}: ${sessionBacklog.waiting} authored order(s) waiting, `
    + `oldest ${waitedFor(sessionBacklog.oldestMs)}`
    + (sessionBacklog.stale > 0 ? `, ${sessionBacklog.stale} over ${Math.round(HANDOFF_STALE_MS / 3_600_000)}h` : "")
    + (sessionBacklog.decisions ? `, ${sessionBacklog.decisions} declared as asking for a decision` : "")
    + (agents !== null && isAbsent(sessionBacklog.session, agents) ? `, NO workspace is labelled "${sessionBacklog.session}"` : "")
    + "\n";
}

/**
 * THE ONE THING A COUNT DOES NOT SAY. Delivery is gated on the TARGET being between tasks, so a target
 * that is never between tasks holds its inbox for ever and no amount of ticking changes that. Nothing
 * here is dropped and nothing here is forced -- #1966's measurement is that forcing a delivery into a
 * working session wipes what it was doing -- so the only thing that clears a stalled inbox is that
 * session finishing a turn, or somebody noticing it never does.
 * @param worst the session whose inbox has held an order the longest
 * @param worst.session the session
 * @param worst.oldestMs how long its oldest order has waited, in milliseconds
 */
function stalledInboxAdvice(worst: { session: string; oldestMs: number; }): string {
  return `QUEUE BACKLOG: "${worst.session}" has held an order for ${waitedFor(worst.oldestMs)}. `
    + "An authored order is delivered only when the gate judges its target BETWEEN TASKS, so a session "
    + "that is never idle never receives one, and nothing here overrides that -- forcing a delivery into "
    + "a working session wipes what it was mid-way through (#1966). If this repeats, that session's "
    + "inbox is not being read: route around it, or stop sending it reports it does not need.\n";
}

/**
 * WHAT IS TRUE OF A SESSION THAT IS NOT THERE: it has no inbox, so nobody is failing to read one. And the order is
 * KEPT, because absent is not ended -- see {@link targetState}.
 * @param worst the session that is not there, and its order
 * @param worst.session the session
 * @param worst.oldestMs how long its order has waited, in milliseconds
 */
function absentAdvice(worst: { session: string; oldestMs: number; }): string {
  return `QUEUE BACKLOG: no session is labelled "${worst.session}", so its order (waiting ${waitedFor(worst.oldestMs)}) `
    + "has no addressee -- this is NOT a busy session's unread inbox. It is KEPT rather than dropped, because "
    + "the tick has no record that this session ended: it may be an instance the gate has not started yet "
    + "(a reviewer is started AFTER an order for it can already be queued), or one that was closed without "
    + "a teardown. If it is neither, re-send the order to whoever holds the row it names.\n";
}

export function isAbsent(session: string, agents: readonly { label: string; }[]): boolean {
  return session !== "engineers" && !agents.some((a) => a.label === session);
}
