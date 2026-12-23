/**
 * The orders retired without a delivery: the ones addressed to a session the org does not know, the record each drop appends, and the rows and pull requests an order names.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { firstLine } from "../herdr-agents.ts";
import { rows } from "../plugins/rows.ts";
import { reviewerInstance } from "../review/review-attribution.ts";
import { HANDOFF_STALE_MS } from "./seat-reset.ts";
import { authorOf, waitedFor } from "./fyi-queue.ts";

/**
 * HOW LONG A QUEUED ORDER'S SESSION MAY BE UNKNOWN TO THE ORG before the order is dropped (agent-org#1416). `unknown` is what herdr reports for a
 * workspace whose pane has no agent: `worker-agent-org-1325` was written for a row that closed, its worktree went, and the order was `UNDELIVERED`
 * on 593 ticks in 26 hours with nothing to drop it. Two hours is the bound a waiting order already has ({@link HANDOFF_STALE_MS}): a session that comes
 * back inside it gets its order, and one that does not is not coming back.
 * WOULD CHANGE ON: a reading of how many `dropped` records' sessions came back inside the bound, from the `reason` each record carries. Moving it is this one line.
 */
export const UNKNOWN_SESSION_MS = HANDOFF_STALE_MS;

/** Where each waiting order's first unknown tick is kept, in milliseconds by order id, beside the queue. */
export const UNKNOWN_SINCE_FILE = "handoff-unknown-since.json";

/** The seats, the reads and the writes one sweep over the queue for unknown sessions makes. */
type UnknownDropDeps = {
  agents: readonly { label: string; status: string; paneless?: boolean; }[]; roster: readonly string[]; isLead: (label: string) => boolean;
  holder: (ref: number) => { open: boolean; sessions: string[]; } | null; post: (args: string[]) => string; queuePath: string; paused: boolean; now?: number;
};

/** One sweep's state: the orders still waiting with their first unknown tick, the ids dropped, and the lines to say. */
type UnknownSweep = { next: Map<string, number>; dropped: Set<string>; lines: string[]; };

/**
 * DROP AN ORDER WHOSE SESSION THE ORG HAS NOT KNOWN FOR A BOUND (agent-org#1416). The order is retired with a record that carries its text, as
 * {@link settleOrphan} does, and the row it names is told by a comment on that row (a report needing no decision is a row write, #2167). The bound is
 * measured from the first tick that saw the session unknown, kept in {@link UNKNOWN_SINCE_FILE}, so one session that comes back is known again and its
 * clock is cleared. NEVER dropped while the account is paused: a paused seat is not unknown, it is waiting for the limit to reset.
 * @param handoffs the queued orders, each with its id, session and prompt
 * @param deps what the tick reads, and where it writes
 * @param deps.agents the seats, each with its label and status
 * @param deps.roster the org's roster of seats
 * @param deps.isLead whether a label is a lead
 * @param deps.holder looks up a row's open state and live sessions, or `null` when GitHub would not say
 * @param deps.post runs a comment command and returns its output
 * @param deps.queuePath the handoff queue's path
 * @param deps.paused whether the account is paused
 * @param deps.now the instant, in epoch milliseconds, the clock by default
 * @returns the orders still waiting, and one line per order dropped
 */
export function dropUnknownHandoffs(handoffs: readonly { id: string; session: string; prompt: string; queuedAt?: number; }[], deps: UnknownDropDeps): { kept: typeof handoffs; lines: string[] } {
  const now = deps.now ?? Date.now();
  const statePath = join(dirname(deps.queuePath), UNKNOWN_SINCE_FILE);
  const since: Record<string, number> = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};
  const sweep: UnknownSweep = { next: new Map(), dropped: new Set(), lines: [] };
  for (const order of handoffs) sweepUnknownOrder({ order, since, now, deps, sweep });
  const next = Object.fromEntries(sweep.next);
  if (JSON.stringify(next) !== JSON.stringify(since)) writeFileSync(statePath, JSON.stringify(next));
  return { kept: handoffs.filter((h) => !sweep.dropped.has(h.id)), lines: sweep.lines };
}

function sweepUnknownOrder({ order, since, now, deps, sweep }: { order: { id: string; session: string; prompt: string; queuedAt?: number; }; since: Record<string, number>; now: number; deps: UnknownDropDeps; sweep: UnknownSweep; }): void {
  if (deps.paused || !sessionUnknown(order.session, deps)) return;
  const first = since[order.id] ?? now;
  if (now - first < UNKNOWN_SESSION_MS) {
    sweep.next.set(order.id, first);
    return;
  }
  sweep.lines.push(...dropUnknownOrder({ order, ageMs: now - first, now, queuePath: deps.queuePath, post: deps.post }));
  sweep.dropped.add(order.id);
}

function dropUnknownOrder({ order, ageMs, now, queuePath, post }: { order: { id: string; session: string; prompt: string; queuedAt?: number; }; ageMs: number; now: number; queuePath: string; post: (args: string[]) => string; }): string[] {
  const waited = waitedFor(ageMs);
  recordDrop(queuePath, order, { reason: `session "${order.session}" is unknown to the org (no pane, not a standing seat) for ${waited}` }, { now });
  const row = namedRefs(order.prompt)[0];
  const said = unknownDropText(order, waited, row);
  return row === undefined ? [said] : [said, ...tellRowOfDrop({ order, waited, row, post })];
}

function unknownDropText(order: { id: string; session: string; prompt: string; }, waited: string, row: number | undefined): string {
  const author = authorOf(order.prompt);
  return `DROPPED ${order.id}: "${order.session}" is unknown to the org (no pane, not a standing seat) and has been for ${waited}, so order `
    + `${order.id}${author === null ? "" : ` from "${author}"`}${row === undefined ? "" : ` carrying #${row}`} has no addressee. It is retired with a record `
    + "(`dropped`, carrying its text), not as a delivery.\n";
}

function tellRowOfDrop({ order, waited, row, post }: { order: { id: string; session: string; }; waited: string; row: number; post: (args: string[]) => string; }): string[] {
  try {
    rows().commentOnRow({ number: row, run: post, body: `Order ${order.id} was written for "${order.session}", which the org has not known for ${waited} `
      + "(no pane, not a standing seat). It was dropped from the queue with a record and nothing was delivered. If the work still needs doing, send it to a session that exists." });
    return [];
  } catch (err) {
    return [`DROP NOT TOLD ON #${row}: ${order.id} was dropped but the comment failed (${firstLine(err)}).\n`];
  }
}

/**
 * The rows and pull requests an order names, as `#<n>`, first appearance first. A bare `#<n>` only: a hash inside a
 * word, a path or a URL fragment is not a reference.
 * @param prompt the order's text
 */
export function namedRefs(prompt: string): number[] {
  return [...new Set([...prompt.matchAll(/(?<![\w/&#])#([1-9][0-9]*)\b/g)].map((m) => Number(m[1])))];
}


/**
 * IS THIS ORDER'S SESSION UNKNOWN TO THE ORG RIGHT NOW: no standing seat, no reviewer instance, no pane that has an agent. An engineer instance
 * (`worker-<n>`) is unknown only when its row is CLOSED, the same reading {@link settleOrphan} takes -- an open row may yet start its instance.
 * A listed seat whose pane is gone is unknown whatever its row says, so its orders age out like any other's.
 * @param session the order's target label
 * @param deps the seats, the roster, the lead check and the holder lookup
 * @param deps.agents the seats, each with its label, status and whether its pane is gone
 * @param deps.roster the org's roster of seats
 * @param deps.isLead whether a label is a lead
 * @param deps.holder looks up a row's open state and live sessions, or `null` when GitHub would not say
 */
function sessionUnknown(session: string, deps: { agents: readonly { label: string; status: string; paneless?: boolean; }[]; roster: readonly string[]; isLead: (label: string) => boolean; holder: (ref: number) => { open: boolean; sessions: string[]; } | null; }): boolean {
  const isOrgSession = session === "engineers" || deps.roster.includes(session) || reviewerInstance(session) !== null || deps.isLead(session);
  if (isOrgSession) return false;
  const seat = deps.agents.find((a) => a.label === session);
  if (seat?.paneless === true) return true;
  if (seat !== undefined && seat.status !== "unknown") return false;
  const row = engineerRow(session);
  if (row === null) return true;
  const facts = deps.holder(row);
  return facts !== null && !facts.open;
}

/**
 * Retire one order as DROPPED, by APPENDING that it was -- never a `delivered` line, because nothing was delivered,
 * and never a rewrite of the log (see {@link dropHandoffs}: no writer removes a line another writer wrote).
 * The record carries what a later reader needs to tell it from a delivery and to act on it: the order id, the
 * target, the age, the reason, the author when the order names one, where it went, and -- when it went nowhere --
 * THE PROMPT ITSELF, so a drop loses no text. {@link readHandoffs} folds it, so the order stops counting as waiting.
 * @param path the queue file the record is appended to
 * @param order the order being dropped
 * @param order.id the order's id
 * @param order.session the seat the order was addressed to
 * @param order.prompt the order's text
 * @param order.queuedAt the instant the order was queued, in epoch milliseconds
 * @param outcome why it was dropped
 * @param outcome.reason the reason, in words
 * @param outcome.reroutedTo the session the order was re-addressed to, when it was
 * @param sink where the record is written, and the instant it is stamped with
 * @param sink.write the file writer, called in append mode
 * @param sink.now the instant, in epoch milliseconds
 */
export function recordDrop(path: string, order: { id: string; session: string; prompt: string; queuedAt?: number; }, { reason, reroutedTo }: { reason: string; reroutedTo?: string; }, { write = writeFileSync, now = Date.now() }: { write?: typeof writeFileSync; now?: number; } = {}) {
  const queuedAt = Number(order.queuedAt ?? now);
  const record = { dropped: order.id, session: order.session, author: authorOf(order.prompt), queuedAt,
    ageMs: Math.max(0, now - queuedAt), at: now, reason, reroutedTo: reroutedTo ?? null,
    prompt: reroutedTo === undefined ? order.prompt : null };
  write(path, `${JSON.stringify(record)}\n`, { flag: "a" });
}

/**
 * The row an engineer instance is named for: `worker-2783` -> 2783. Anything else is `null`.
 * @param session the seat's label
 */
export function engineerRow(session: string): number | null {
  const found = /^worker-([1-9][0-9]*)$/.exec(session);
  return found === null ? null : Number(found[1]);
}
