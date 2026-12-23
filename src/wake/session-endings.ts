import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { readReviewerRegistry } from "../work-gate/causes/org-health-reviewer-auth.ts";
import { reviewerInstance } from "../review/review-attribution.ts";
import { REPO } from "../project-identity.ts";
import { rows } from "../plugins/rows.ts";
import { roleBriefPath } from "../project-roles.ts";
import { SESSION_PREFIX } from "../project-vocabulary.ts";
import { firstLine } from "../herdr-agents.ts";
import { reviewerPathsFrom, type CheckoutDeps } from "./reviewer-tokens-and-checkouts.ts";
import { authorOf, deliver, isAbsent, readReviewerEndings, waitedFor } from "./fyi-queue.ts";
import { readSpareRegistry, type OrderClock, type SpareCycle } from "./fyi-delivery-and-limits.ts";
import { ESCALATED, HANDOFF_STALE_MS, JUDGMENT_TTL_MS, RESET, VOIDED, dropHandoffs, ledgerKeyOf, queueHandoff } from "./seat-reset.ts";
import { defaultGh, defaultRun } from "./exit-and-limits.ts";
import { HANDOFF_BATCH_BYTES, handoffBatches } from "../ticket-mode/seat-prompt/handoff-batch.ts";
export { HANDOFF_BATCH_BYTES, MAX_LISTED_DECISIONS, decisionHeader, handoffBatches, handoffOrder, targetLabelBytes } from "../ticket-mode/seat-prompt/handoff-batch.ts";

/**
 * The ended labels, read from the state beside the ledger. THROWS on an unreadable file, and the tick treats that
 * as "no evidence": nothing is dropped on a reading that could not be made.
 * @param ledgerPath the delivery ledger's path, beside which the state files are read
 * @param read how the files are read, the real reader by default
 */
export function endedSessionsAt(ledgerPath: string, read: typeof readFileSync = readFileSync): Map<string, number> {
  const spares = sparePathsFrom(ledgerPath);
  const reviewers = reviewerPathsFrom(ledgerPath);
  return endedSessions({
    cycles: readSpareCycles(spares.cycles, read),
    endings: readReviewerEndings(reviewers.endings, read),
    registries: [readSpareRegistry(spares.registry, read), readReviewerRegistry(reviewers.registry)],
  });
}

/**
 * WHICH LABELS ARE KNOWN TO HAVE ENDED, and when -- the signal this row names: a TORN-DOWN INSTANCE'S RECORD.
 * `cycles` is the spare ledger (one line per engineer instance {@link endFinishedSpares} closed) and `endings` is
 * the reviewer ledger; each is written by the teardown at the moment it closes a workspace, so a line is a fact
 * that the instance existed and was ended on purpose. It costs two local file reads and NO API call.
 *
 * A LABEL THAT STARTED AGAIN IS NOT ENDED. Spare labels are reused (`nextSpareLabel`), and `registries` hold what
 * each start path has registered and not yet ended: an entry stamped at or after the ending is a later instance
 * under the same name, and the label leaves the map. (`registerSpawn` stamps a failed cycle and the new entry with
 * the same `now`, which is why the comparison is `>=`.)
 *
 * WHAT IS NOT IN THE MAP, ON PURPOSE: a label that was never started (`reviewer-<n>` before the gate starts it),
 * and one registered and then missing with no ending -- closed by hand or crashed, which is a failed cycle for
 * the ledger to say and not a fact this function may act on.
 *
 *
 * @returns label -> when its latest ending was recorded (ms)
 */
export function endedSessions({ cycles, endings, registries }: {
        cycles: { role: string; at: number; }[]; endings: { session: string; at: string; }[];
        registries: Record<string, { spawnedAt: number; }>[];
    }): Map<string, number> {
  const ended: Map<string, number> = new Map();
  const note = (label: unknown, at: number) => {
    if (typeof label !== "string" || label === "?" || !Number.isFinite(at)) return;
    if (at > (ended.get(label) ?? -Infinity)) ended.set(label, at);
  };
  for (const cycle of cycles) note(cycle.role, Number(cycle.at));
  for (const ending of endings) note(ending.session, Date.parse(ending.at));
  for (const registry of registries) {
    Object.entries(registry).forEach(([label, started]) => {
      if (started.spawnedAt >= (ended.get(label) ?? Infinity)) ended.delete(label);
    });
  }
  return ended;
}

/** How many of an order's references are looked up: the order names its subject early, and every lookup is an API call. */
const MAX_REFS_LOOKED_UP = 3;

export type EndedDeps = {agents: readonly {label: string}[], ended: ReadonlyMap<string, number>, holder: (ref: number) => {open: boolean, sessions: string[]} | null, queuePath: string, write?: typeof writeFileSync, now?: number};

/**
 * RESOLVE EVERY ORDER WHOSE TARGET HAS ENDED, on the first tick that sees the target gone (#2459 done-when 1c), by
 * re-addressing it to the live session that holds what it names, else dropping it with a record. Anything else is
 * left exactly as it was: a live target, an absent one, and an ended one whose holder could not be read.
 *
 * THE NEW ORDER IS WRITTEN BEFORE THE OLD ONE IS RETIRED, so a crash between the two leaves the order twice --
 * visible, and harmless to whoever reads it -- and never zero times, which is the defect this queue exists to
 * remove. The re-addressed order keeps its `queuedAt` and its `decision`: the wait is still measured from when
 * the author first asked, and an ask stays an ask.
 *
 *
 *
 * @param handoffs the queued orders, each with its id, session and prompt
 * @param deps what the tick reads: the seats, the ended labels, the holder lookup and the queue path
 * @returns the ids no longer waiting, and what to say about each order touched
 */
export function resolveEndedHandoffs(handoffs: readonly { id: string; session: string; prompt: string; queuedAt?: number; decision?: boolean; fyi?: boolean; }[], deps: EndedDeps): { settled: string[]; lines: string[]; } {
  const asked: Map<number, { open: boolean; sessions: string[]; } | null> = new Map();
  const holder = (ref: number) => {
    if (!asked.has(ref)) asked.set(ref, deps.holder(ref));
    return asked.get(ref) ?? null;
  };
  const settled: string[] = [];
  const lines: string[] = [];
  for (const order of handoffs) {
    const state = targetState(order.session, deps.agents, deps.ended);
    const line = state === "ended" ? settle(order, readdress(order, deps.agents, holder), deps)
      : state === "absent" ? settleOrphan(order, holder, deps) : null;
    if (line === null) continue;
    lines.push(line.said);
    if (line.done) settled.push(order.id);
  }
  return { settled, lines };
}

/**
 * WHO NOW HOLDS WHAT THE ORDER IS ABOUT, or why nobody does. The order's first references are asked of
 * `holder` -- an OPEN row or pull request carrying a `session:` label naming a session that is live -- and the first
 * to have one is where the order goes. A reference that is closed, or held by nobody live, is skipped.
 *
 * A LOOKUP THAT CANNOT ASK ENDS NOTHING: `holder` answers `null` for a GitHub that would not say, and that is
 * `unknown`, never `none` -- an order is dropped only when GitHub said nobody holds what it names.
 *
 * THE AUTHOR IS NOT AN ADDRESSEE (#2853): an order whose only live holder is the session that WROTE it is `author`,
 * and is dropped -- `worker-2783` wrote an order for `reviewer-2826`, the reviewer ended, and the "holder of #2783"
 * was `worker-2783` itself, so the order was queued back to its author for ever. An author does not need to be told
 * what it wrote; another live holder, on this reference or a LATER one, still wins.
 * @param order the queued order, whose prompt names the rows and pull requests it is about
 * @param order.session the seat the order is addressed to
 * @param order.prompt the order's text
 * @param agents the seats, each with its label
 * @param holder looks up a reference's open state and live sessions, or `null` when GitHub would not say
 */
function readdress(order: { session: string; prompt: string; }, agents: readonly { label: string; }[], holder: (ref: number) => { open: boolean; sessions: string[]; } | null): { to: string; ref: number; } | { author: string; ref: number; } | { none: true; looked: number[]; } |
{ unknown: string; } {
  const refs = namedRefs(order.prompt).slice(0, MAX_REFS_LOOKED_UP);
  const author = authorOf(order.prompt);
  let authorOnly: { author: string; ref: number; } | undefined;
  for (const ref of refs) {
    const facts = holder(ref);
    if (facts === null) return { unknown: `could not read who holds #${ref}` };
    const live = facts.open ? facts.sessions.filter((s) => s !== order.session && !isAbsent(s, agents)) : [];
    const to = live.find((s) => s !== author);
    if (to !== undefined) return { to, ref };
    if (live.length > 0 && authorOnly === undefined) authorOnly = { author: (author as string), ref };
  }
  return authorOnly ?? { none: true, looked: refs };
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
 * ABSENT IS NOT ENDED, and this is the whole trap (#2459 done-when 4). `live`: the workspace exists, so
 * {@link route} decides -- delivered between tasks, refused while busy, exactly as before. `ended`: it does not
 * exist AND a teardown recorded that it was closed. `absent`: it does not exist and nothing says it ever did --
 * `reviewer-<n>` is started by the gate AFTER an order for it may already be queued, so treating every missing
 * label as ended would drop a reviewer's first order.
 *
 * `engineers` is the pool, never a label of its own, and `route` resolves it.
 * @param session the order's target label
 * @param agents the seats, each with its label
 * @param ended the ended labels, by the time each ended
 */
export function targetState(session: string, agents: readonly { label: string; }[], ended: ReadonlyMap<string, number>): "live" | "ended" | "absent" {
  if (!isAbsent(session, agents)) return "live";
  return ended.has(session) ? "ended" : "absent";
}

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
export function dropUnknownHandoffs(handoffs: readonly { id: string; session: string; prompt: string; queuedAt?: number; }[], deps: {
  agents: readonly { label: string; status: string; paneless?: boolean; }[]; roster: readonly string[]; isLead: (label: string) => boolean;
  holder: (ref: number) => { open: boolean; sessions: string[]; } | null; post: (args: string[]) => string; queuePath: string; paused: boolean; now?: number;
}): { kept: typeof handoffs; lines: string[] } {
  const now = deps.now ?? Date.now();
  const statePath = join(dirname(deps.queuePath), UNKNOWN_SINCE_FILE);
  const since: Record<string, number> = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};
  const next: Record<string, number> = {};
  const dropped = new Set<string>();
  const lines: string[] = [];
  for (const order of handoffs) {
    if (deps.paused || !sessionUnknown(order.session, deps)) continue;
    const first = since[order.id] ?? now;
    if (now - first < UNKNOWN_SESSION_MS) { next[order.id] = first; continue; }
    const author = authorOf(order.prompt);
    const row = namedRefs(order.prompt)[0];
    const waited = waitedFor(now - first);
    recordDrop(deps.queuePath, order, { reason: `session "${order.session}" is unknown to the org (no pane, not a standing seat) for ${waited}` }, { now });
    dropped.add(order.id);
    lines.push(`DROPPED ${order.id}: "${order.session}" is unknown to the org (no pane, not a standing seat) and has been for ${waited}, so order `
      + `${order.id}${author === null ? "" : ` from "${author}"`}${row === undefined ? "" : ` carrying #${row}`} has no addressee. It is retired with a record `
      + "(`dropped`, carrying its text), not as a delivery.\n");
    if (row === undefined) continue;
    try {
      rows().commentOnRow({ number: row, run: deps.post, body: `Order ${order.id} was written for "${order.session}", which the org has not known for ${waited} `
        + "(no pane, not a standing seat). It was dropped from the queue with a record and nothing was delivered. If the work still needs doing, send it to a session that exists." });
    } catch (err) {
      lines.push(`DROP NOT TOLD ON #${row}: ${order.id} was dropped but the comment failed (${firstLine(err)}).\n`);
    }
  }
  if (JSON.stringify(next) !== JSON.stringify(since)) writeFileSync(statePath, JSON.stringify(next));
  return { kept: handoffs.filter((h) => !dropped.has(h.id)), lines };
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
function engineerRow(session: string): number | null {
  const found = /^worker-([1-9][0-9]*)$/.exec(session);
  return found === null ? null : Number(found[1]);
}

/**
 * AN ORDER FOR AN ENGINEER INSTANCE THAT IS GONE AND WHOSE ROW IS CLOSED HAS NOBODY TO WAIT FOR (#2853). `absent` is
 * kept in general ({@link targetState}) because the tick has no record of an ending -- and `worker-2783` left without
 * the teardown, so it never gets one. An engineer instance is named for its row (#2469) and never started twice, so
 * once GitHub says the row is closed nothing will ever start under that name. A row that is open keeps its order (an
 * instance may yet start), and a row GitHub would not read keeps it too: dropped only on a reading that was made.
 *
 *
 * @param order the queued order
 * @param order.id the order's id
 * @param order.session the seat the order is addressed to
 * @param order.prompt the order's text
 * @param order.queuedAt the instant the order was queued, in epoch milliseconds
 * @param holder looks up a row's open state and live sessions, or `null` when GitHub would not say
 * @param deps the queue path and the clock
 * @returns `null` when the order is none of this function's business
 */
function settleOrphan(order: { id: string; session: string; prompt: string; queuedAt?: number; }, holder: (ref: number) => { open: boolean; sessions: string[]; } | null, deps: EndedDeps): { done: boolean; said: string; } | null {
  const row = engineerRow(order.session);
  if (row === null) return null;
  const facts = holder(row);
  if (facts === null || facts.open) return null;
  const now = deps.now ?? Date.now();
  const author = authorOf(order.prompt);
  recordDrop(deps.queuePath, order, { reason: `target has no workspace and its row #${row} is closed` }, { write: deps.write, now });
  return { done: true, said: `DROPPED ${order.id}: "${order.session}" has no workspace and its row #${row} is closed, so order `
    + `${order.id}${author === null ? "" : ` from "${author}"`} (waited ${waitedFor(now - Number(order.queuedAt ?? now))}) has no `
    + "addressee and never will. It is retired with a record (`dropped`, carrying its text), not as a delivery.\n" };
}

/**
 * Carry out one order's outcome, and say it. The line NAMES THE TARGET AS GONE -- never as busy -- and says what was
 * done about the order, who wrote it, and how long it waited.
 * @param order the queued order
 * @param order.id the order's id
 * @param order.session the seat the order is addressed to
 * @param order.prompt the order's text
 * @param order.queuedAt the instant the order was queued, in epoch milliseconds
 * @param order.decision whether the order is a decision
 * @param order.fyi whether the order is an FYI
 * @param outcome what the tick found for the order's target
 * @param deps the queue path, the clock and the write seam
 */
export function settle(order: { id: string; session: string; prompt: string; queuedAt?: number; decision?: boolean; fyi?: boolean; }, outcome: ReturnType<typeof readdress>, deps: EndedDeps): { done: boolean; said: string; } {
  const now = deps.now ?? Date.now();
  const io = { write: deps.write, now };
  const author = authorOf(order.prompt);
  const gone = `"${order.session}" has ENDED (torn down ${new Date(deps.ended.get(order.session) ?? 0).toISOString()}), `
    + `so order ${order.id}${author === null ? "" : ` from "${author}"`} (waited ${waitedFor(now - Number(order.queuedAt ?? now))}) has no addressee`;
  if ("unknown" in outcome) {
    return { done: false, said: `ENDED SESSION, ORDER KEPT ${order.id}: ${gone}; ${outcome.unknown}, so it is `
      + "neither re-addressed nor dropped and is asked again next tick.\n" };
  }
  if ("to" in outcome) {
    const entry = queueHandoff(deps.queuePath, { session: outcome.to, decision: order.decision === true, fyi: order.fyi === true,
      prompt: `${order.prompt}\n\n(Re-addressed by the tick: this was written for "${order.session}", which has ended. `
        + `You hold #${outcome.ref}, which it names.)`, now: Number(order.queuedAt ?? now), write: deps.write });
    recordDrop(deps.queuePath, order, { reason: `target ended; re-addressed to the holder of #${outcome.ref}`,
      reroutedTo: outcome.to }, io);
    return { done: true, said: `RE-ADDRESSED ${order.id}: ${gone}. #${outcome.ref} is held by live "${outcome.to}", `
      + `so it now waits there as ${entry.id}.\n` };
  }
  if ("author" in outcome) {
    recordDrop(deps.queuePath, order, { reason: `target ended; the only live holder of #${outcome.ref} is its own author "${outcome.author}"` }, io);
    return { done: true, said: `DROPPED ${order.id}: ${gone}, and the only live holder of #${outcome.ref} is "${outcome.author}", `
      + "who wrote it. An author is not told what it wrote; it is retired with a record (`dropped`, carrying its text).\n" };
  }
  const named = outcome.looked.length === 0 ? "names no row or pull request"
    : `names ${outcome.looked.map((n) => `#${n}`).join(", ")}, none open and held by a live session`;
  recordDrop(deps.queuePath, order, { reason: `target ended; the order ${named}` }, io);
  return { done: true, said: `DROPPED ${order.id}: ${gone}, and it ${named}. It is retired with a record `
    + "(`dropped`, carrying its text), not as a delivery.\n" };
}

/**
 * Who holds a row or pull request, from GitHub's REST issue read (which answers for both, and spends the CORE pool
 * rather than GRAPHQL). `null` for anything GitHub would not say; a reference that does not exist is CLOSED and
 * held by nobody, because an order mentioning `#99999` in prose must not be kept for ever by a 404.
 * @param ref the row or pull request number
 * @param run runs a `gh` command and returns its output
 */
export function holderOf(ref: number, run: (args: string[]) => string = defaultGh): { open: boolean; sessions: string[]; } | null {
  try {
    const read = rows().issueStateAndLabelsOf({ repo: REPO, number: ref, run });
    if (read === null) return { open: false, sessions: [] };
    const sessions = read.labels.filter((label) => label.startsWith(SESSION_PREFIX))
      .map((label) => label.slice(SESSION_PREFIX.length)).sort();
    return { open: read.open, sessions };
  } catch {
    return null;
  }
}

/**
 * THE KERNEL'S CEILING ON ONE ARGUMENT, and the reason a batch is bounded rather than unbounded.
 *
 * `deliver` hands the prompt to `execFileSync` as a single argv entry, and Linux caps one entry at
 * `MAX_ARG_STRLEN` -- 32 pages. MEASURED ON THIS HOST 2026-09-23 by spawning `/bin/true` with arguments
 * of increasing length: 131,071 bytes is accepted and 131,072 is `E2BIG`. The queue that produced this
 * row held 136,919 characters for one session, SO AN UNBOUNDED "ONE DELIVERY WHOSE BODY IS ALL 57
 * REPORTS" WOULD HAVE FAILED OUTRIGHT on the very backlog it was written for -- and failed as a herdr
 * refusal, which `deliver` reports and leaves queued, i.e. a stall with an error message on it.
 */
export const PROMPT_ARG_MAX = 131_072;

/**
 * Deliver what is queued, drop what landed, and say which sessions are now busy.
 *
 * REUSES `deliver` WHOLE, AND `record` IS THE SEAM THAT MAKES THAT HONEST. `deliver` calls `record` only
 * after herdr has accepted the prompt -- it is the ledger hook -- so passing a collector instead of the
 * ledger writer gets exactly the ids that landed, with the report-before-record rule already applied and
 * no second copy of the route/clear/prompt loop to drift from the first.
 *
 * NO LEDGER AND NO `counts`: an authored order has no causeKey to dedupe on and no cause that can stay
 * true after it is answered, so `undelivered` and `MAX_DELIVERIES` would both be answering a question
 * nobody is asking here. See {@link handoffId}.
 *
 *
 *
 *
 * @param handoffs the queued handoffs, each with its id, session and prompt
 * @param agents the seats, each with its label and live status
 * @param roster the org's roster of seats
 * @param [deps] `goneSeats` is `deliver`'s (#3568), passed straight through; `clock` is
 *   `deliver`'s last-order record (#3440), passed straight through; `sleep` is `deliver`'s clear settle,
 *   passed straight through (#2546); `contextRoot` is `deliver`'s compact-check transcript root, the same way (#2688);
 *   `checkout` is the seam a live reviewer's re-point reads, the same way (#3031: a handoff now reaches one);
 *   `session` is the herdr session the seat is cleared and prompted in, `deliver`'s, `org` by default (HEY-103)
 * @param deps.run how herdr commands run, `deliver`'s seam, defaulted to the real run
 * @param deps.queuePath the handoff queue's path, from which the delivered IDs are dropped
 * @param deps.drop how the delivered IDs leave the queue, defaulted to `dropHandoffs`
 * @param deps.now the instant the batches are made at, in epoch milliseconds
 * @param deps.budget how many bytes a batch may carry
 * @param deps.unavailable the seam that says why a seat's label is unavailable, `deliver`'s
 * @param deps.sleep `deliver`'s clear settle, passed straight through (#2546)
 * @param deps.contextRoot `deliver`'s compact-check transcript root, the same way (#2688)
 * @param deps.checkout the seam a live reviewer's re-point reads, the same way (#3031: a handoff now reaches one)
 * @param deps.clock `deliver`'s last-order record (#3440), passed straight through
 * @param deps.goneSeats `deliver`'s gone seats (#3568), passed straight through
 * @param deps.session the herdr session the seat is cleared and prompted in, `deliver`'s, `org` by default (HEY-103)
 * @returns `ids` is every
 *   order a delivery CARRIED, which is what the caller subtracts before calling anything still stale; `settled` and `goneSeats` are `deliver`'s (#3568)
 */
export function deliverHandoffs(handoffs: { id: string; session: string; prompt: string; queuedAt?: number; decision?: boolean; }[], agents: { label: string; status: string; }[], roster: string[],
  { run = defaultRun, queuePath, drop = dropHandoffs, now = Date.now(),
    budget = HANDOFF_BATCH_BYTES, unavailable, sleep, contextRoot, checkout, clock, goneSeats, session }: {
          run?: (args: string[]) => string; queuePath?: string; drop?: typeof dropHandoffs;
          now?: number; budget?: number; unavailable?: (label: string) => string | null;
          sleep?: (ms: number) => void; contextRoot?: string; checkout?: CheckoutDeps; clock?: OrderClock;
          goneSeats?: ReadonlyMap<string, string>; session?: string;
      } = {}): { sent: string[]; refused: string[]; settled: string[]; goneSeats: Map<string, string>; ids: string[]; busied: Set<string>; } {
  const batches = handoffBatches(handoffs, { now, budget, roster });
  const landed: string[] = [];
  const { sent, refused, settled, goneSeats: gone } = deliver(batches, agents, roster,
    { run, record: (key) => landed.push(key), unavailable, sleep, contextRoot, checkout, clock, goneSeats, session });
  const done = new Set(landed);
  const delivered = batches.filter((b) => done.has(b.causeKey));
  const ids = delivered.flatMap((b) => b.ids);
  if (queuePath) drop(queuePath, ids);
  return { sent, refused, settled, goneSeats: gone, ids, busied: new Set(delivered.map((b) => b.session)) };
}

/**
 * HOW LONG A WAKE COUNTS FOR. After this, a cause still true is asked again.
 *
 * THE LEDGER RECORDED "I SENT A PROMPT", NOT "THE WORK GOT DONE", AND THAT IS WHY THE ORG KEPT GOING
 * QUIET WITH WORK IN FRONT OF IT. Every wake was one-shot and permanent: the moment an agent was prompted
 * about a row, that key was spent for ever, so an agent that then failed, stalled, ran out of context or
 * simply did not claim left the row stranded and nothing ever offered it again.
 *
 * Measured 2026-09-18: rows #1433 and #1435 Ready and unclaimed, zero open pull requests, all eight
 * sessions idle, the gate emitting both orders correctly -- and the tick exiting QUIET, because
 * `engineers/ready-row-unclaimed/1433` and `/1435` were already in the ledger from the night before.
 *
 * I built that deliberately and wrote the justification into this file -- *"a ledger keyed on anything
 * this script chose would re-wake every tick"* -- which is true, and I solved it by never re-waking at
 * all. The answer is a WINDOW, not a choice between spam and silence.
 *
 * TWENTY MINUTES, and the number comes from the org's own liveness rule rather than from taste.
 * `product-manager.md` measures a claim as live "while its branch has a push or its row has a comment
 * from the claimant in the last four hours"; four hours is the right patience for work already begun and
 * far too long for work never begun -- a row nobody claimed sits idle for that whole window with
 * engineers free. Twenty minutes is ten ticks: long enough that an agent reading a brief and claiming a
 * row is never interrupted, short enough that a wake which did not stick costs one idle engineer twenty
 * minutes rather than a night.
 *
 * HOW MUCH OF WHAT THIS WINDOW RE-HANDS IS REDUNDANT -- a READING AT A MOMENT, re-run before quoting (#2280).
 * DEFINITION: a delivery is REDUNDANT when the same causeKey (which carries the PR head, so "the same
 * subject at the same commit") was already delivered to the same addressee -- the recorded recipient for a
 * pool order, else the key's first segment. It is a DEFECT only when the earlier delivery was younger than
 * this window (or `JUDGMENT_TTL_MS` for a judgment cause); a re-ask AFTER it is this window working.
 * MEASURED 2026-09-24T11:16Z at 65eb7e978, over the whole `wake-ledger` (2026-09-18T07:23Z onward, 1,184
 * dated deliveries, across eleven addressees -- nine named in the comment, plus `worker-4` and `worker-5`,
 * one delivery each, 0 redundant, pool orders whose recorded recipient is not the key's first segment):
 * 454 redundant, of which 447 are re-asks after the window and 7 are inside it. The 7:
 * five on 2026-09-18 before `JUDGMENT_TTL_MS` shipped, two on 2026-09-19 13:24Z one second apart in
 * lockstep (two wake processes over one ledger; cause not established). None since. The 506-of-1,046
 * reported for #2280 was NOT reproduced: 422 of the first 1,046 deliveries. `wake-rehand.test.ts` pins the
 * composed path against the seven.
 */
export const WAKE_TTL_MS = 20 * 60 * 1000;
export const NO_CLEAR_FIELD = "no-clear";

/**
 * One delivery's ledger line. The recipient rides AFTER the key, and so does `no-clear` (with an empty recipient
 * field when there is none), so `ledgerKeyOf` -- which every reader goes through -- still finds the same key and the
 * dedupe is untouched.
 * @param at the delivery's instant, in epoch milliseconds
 * @param key the cause key delivered
 * @param recipient the session the delivery went to, or empty when there is none
 * @param options the delivery's flags
 * @param options.noClear whether the seat was not cleared before the prompt
 */
export function ledgerLine(at: number, key: string, recipient?: string, { noClear = false }: { noClear?: boolean; } = {}): string {
  const fields = noClear ? [recipient ?? "", NO_CLEAR_FIELD] : recipient ? [recipient] : [];
  return `${[at, key, ...fields].join("\t")}\n`;
}

/**
 * The causeKeys still counted as delivered, given the clock.
 *
 * A LINE IS `<epochMs>\t<causeKey>[\t<recipient>[\tno-clear]]` (see {@link ledgerKeyOf}). Lines without a tab are read as OLD -- the format before this
 * change, written by a version that recorded no time -- and they expire immediately rather than being
 * discarded or kept for ever. Discarding them would re-wake every cause the moment this ships; keeping
 * them for ever is the bug. Expiring them is the honest reading: a wake whose age cannot be known has no
 * claim on the present.
 *
 * A missing file is an empty ledger; an unreadable one is NOT.
 *
 * WHAT THE LEDGER DELIBERATELY DOES NOT RECORD IS OUTCOME. Every `causeKey` is derived by `work-gate`
 * from GitHub state alone, so "did the work get done" is already answered by GitHub: an engineer who
 * claims a row gives it `in-progress`, the row leaves the unclaimed set, and the cause is never emitted
 * again whatever this file believes. A status column here would be a SECOND COPY of that answer, and the
 * two would disagree the first time a claim was made outside a wake. The ledger answers one question --
 * *did I just ask?* -- which is a question about time.
 *
 * IT DOES COUNT REPEATS, because a cause that keeps coming back is not a timing problem. A row offered
 * ten times and never claimed says something is wrong with the row, the prompt, or the engineer, and
 * retrying it silently for ever is the same defect as never retrying at all, only noisier.
 * A judgment cause's answer is durable, so it keeps a longer window than a delivery cause, but not an infinite one, because an answer that never expired silenced an idle queue for four hours.
 * @param path the delivery ledger's path
 * @param read how the file is read, the real reader by default
 * @param now the instant the window is measured from, in epoch milliseconds
 * @param judgment the causes whose answer is a judgment
 */
export function readLedger(path: string, read: (p: any, enc: any) => any = readFileSync, now: number = Date.now(), judgment = new Set()): Set<string> {
  let raw;
  try {
    raw = String(read(path, "utf8"));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return new Set();
    throw err;
  }
  const times = deliveryTimes(raw);
  const live = new Set<string>();
  for (const [key, list] of times) {
    const cause = key.split("/")[1] ?? "";
    const ttl = judgment.has(cause) ? JUDGMENT_TTL_MS : WAKE_TTL_MS;
    if (list.length > 0 && now - Math.max(...list) < ttl) live.add(key);
  }
  return live;
}

/**
 * Every counted delivery's time, per key, from the ledger's text: a line without a tab is OLD (unknown age, so not live), a malformed one
 * reads the same, and a VOIDED line takes one delivery back (#2470).
 * @param raw the ledger's text
 */
function deliveryTimes(raw: string): Map<string, number[]> {
  const times: Map<string, number[]> = new Map();
  for (const line of raw.split("\n")) {
    const text = line.trim();
    const tab = text.indexOf("\t");
    if (!text || tab < 0) continue;
    const at = Number(text.slice(0, tab));
    const key = ledgerKeyOf(text.slice(tab + 1));
    if (!Number.isFinite(at) || !key) continue;
    if (key.startsWith(`${VOIDED}\t`)) takeBackDelivery(times, key.slice(VOIDED.length + 1), Number(text.split("\t")[3]));
    else times.set(key, [...(times.get(key) ?? []), at]);
  }
  return times;
}

/**
 * A VOIDED LINE TAKES BACK ONE DELIVERY (#2470, done-when 11d): the one at `deliveredAt`, or the newest when that time is not on the
 * ledger. A delivery a restart killed never reached its target, so it must not keep the cause live for the window (the gate's order would
 * then be dropped as "already delivered", silently, for twenty minutes or two hours) and must not spend `MAX_DELIVERIES`.
 * @param times each cause key's delivery times, changed in place
 * @param key the cause key the voided delivery was for
 * @param deliveredAt the instant of the delivery being taken back, in epoch milliseconds
 */
function takeBackDelivery(times: Map<string, number[]>, key: string, deliveredAt: number) {
  const list = times.get(key);
  if (list === undefined || list.length === 0) return;
  const at = list.lastIndexOf(deliveredAt);
  list.splice(at === -1 ? list.length - 1 : at, 1);
}

/**
 * The one engineer brief, from the repository root: general lessons, the acceptance standard, the resource ban.
 * A FUNCTION AND NOT A CONSTANT (HEY-104): its path comes from the project's declaration, which a ticket-only host does not have, so a constant threw when `seat-drain.ts` was imported there.
 */
export const engineerBrief = (): string => roleBriefPath("engineer.md").relative;

/**
 * The causeKeys already escalated IN THEIR CURRENT RUN, and so not to be labelled again (#2462).
 *
 * Removing the escalation label is the act of clearing (`escalateStuck`), and the gate read it as nothing: the count
 * that tripped the breaker is still at the cap and the cause is still emitted, so the next tick labelled the row
 * again. Measured 2026-09-25: #2451, #2258 and #2223 were re-labelled 28 s, 27 s and 26 s after a person removed
 * the label. The state after removal is exactly the state before it, so the only thing that can tell the two
 * apart is a record that the first escalation happened.
 *
 * A RUN ENDS THE MARK. A `RESET` (`endedRuns`: the cause stopped being emitted) removes it, and so does any
 * ordinary delivery line after it -- a key at the cap is not delivered, so a delivery means the run began again.
 * A CHANGED causeKey is a different key and was never marked, which is the whole "until the cause changes" of it.
 * @param path the ledger's path
 * @param read how the file is read, the real reader by default
 */
export function escalatedKeys(path: string, read: (p: any, enc: any) => any = readFileSync): Set<string> {
  const escalated: Set<string> = new Set();
  let raw;
  try {
    raw = String(read(path, "utf8"));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return escalated;
    throw err;
  }
  for (const line of raw.split("\n")) {
    const tab = line.trim().indexOf("\t");
    if (tab < 0) continue;
    const key = ledgerKeyOf(line.trim().slice(tab + 1));
    if (key.startsWith(`${ESCALATED}\t`)) escalated.add(key.slice(ESCALATED.length + 1));
    else if (key.startsWith(`${RESET}\t`)) escalated.delete(key.slice(RESET.length + 1));
    else escalated.delete(key);
  }
  return escalated;
}

/**
 * The causeKeys whose RUN OF DELIVERIES HAS ENDED -- emitted on the previous tick, absent from this one.
 *
 * THE LEDGER RECORDS DELIVERIES, NOT EMISSIONS, AND THAT IS THE WHOLE DEFECT. `MAX_DELIVERIES` exists to
 * stop a cause that keeps coming back and going nowhere, and it counted every delivery a key ever had.
 * Measured 2026-09-18: `ceo/ready-row-unclaimed/1452` spent all six of its deliveries in the morning
 * while B4 genuinely blocked the row behind an open PR. That PR merged, the row became claimable, and
 * the cap kept it silent for NINE HOURS -- the queue's only actionable job, and nothing could offer it.
 *
 * A TIME WINDOW CANNOT FIX THIS, and that was the first thing tried. Those six deliveries span 2h10m,
 * because each one has to wait out the 20-minute liveness TTL; any window long enough for the cap to
 * trigger at all still contains them. The signal is not "how long ago" but "did the cause STOP being
 * true and start again" -- and a gap in DELIVERY looks identical to a gap in EMISSION from the ledger
 * alone. So the emitted set is written down each tick, and the difference is what ends a run.
 *
 * @param emitted this tick's causeKeys
 * @param path where the previous tick's set is remembered
 *
 * @param files how the previous set is read and the new one written, the real file calls by default
 * @param files.read the file reader
 * @param files.write the file writer
 * @returns the keys to mark RESET, in the order they were last seen
 */
export function endedRuns(emitted: string[], path: string, { read = readFileSync, write = writeFileSync }: { read?: typeof readFileSync; write?: typeof writeFileSync; } = {}): string[] {
  let previous: string[] = [];
  try {
    previous = String(read(path, "utf8")).split("\n").map((line) => line.trim()).filter(Boolean);
  } catch (err) {
    if ((err as any)?.code !== "ENOENT") throw err;
  }
  const now = new Set(emitted);
  mkdirSync(dirname(path), { recursive: true });
  write(path, `${emitted.join("\n")}\n`);
  return previous.filter((key) => !now.has(key));
}

/** `<causeKey>: "<seat>" is working`, which is `route`'s own refusal for a seat mid-turn, with `routeWithFallback`'s second half when the order had one, and {@link relaneTarget}'s when it was over the bound and nobody was free. */
export const BUSY_SEAT_REFUSAL = /^(\S+): ("[^"]+" is working(?:; and the fallback "[^"]+": "[^"]+" is working)?(?:; not re-laned: [^;]+)?)$/;

/**
 * HOW LONG A READY ROW MAY WAIT FOR A FREE ENGINEER SEAT BEFORE IT IS "NOWHERE TO GO" AFTER ALL (a11ign/a11ign#3266): HALF AN HOUR.
 *
 * MEASURED 2026-10-03 from `journalctl --user -u a11ign-work-tick` over 2026-10-01T00:00+01:00 to 2026-10-03T15:30+01:00 (947 `ready-row-unclaimed`
 * lines): every run of consecutive ticks refusing one row's offer in the capacity shape ({@link CAPACITY_REFUSAL}; a gap over 10 minutes ends a run),
 * kept only if `WOKE <seat> <- engineers/ready-row-unclaimed/<row>` followed within 6 minutes, i.e. the wait ENDED in a claim. Of 67 such runs:
 * p50 0 min, p90 7, p99 13, MAX 13 (`#3256`). A tick is 2 minutes, so each is good to +-2. Half an hour is the first round number above that
 * maximum with a margin of more than twice: a ready row nobody could take for longer IS "no session is taking this work", and the answer then is
 * more seats, which is `ceo`'s call and is reported there. SIZED SEPARATELY FROM {@link BUSY_SEAT_DEFERRAL_MS}: that is a seat mid-turn (50 min).
 */
export const CAPACITY_WAIT_LIMIT_MS = 30 * 60 * 1000;

/** One seat as `route` writes it into a refusal when nothing is wrong with it but its load: `working`, a spare that holds or has held its one row ({@link spentSeen}), or one that waits for its own ({@link spareForOtherRow}). */
const LOADED_SEAT = String.raw`[\w.-]+=(?:working|has held #\d+(?:, #\d+)*: one instance, one row \(#2407\)|is for \S+ only: one instance, one row \(#2407\))`;

/**
 * What {@link routeWithFallback} puts BEFORE the pool's refusal when the order's own session is gone and it fell back to `engineers` (a11ign/a11ign#3814): a `trunk-red`
 * order for a merged PR whose author has ended waited as a fault from its first tick, 30 ticks running, on a pool that was merely full. ONLY AN ABSENT AUTHOR AND ONLY
 * THE `engineers` POOL: a first half that says the author is `working` is {@link BUSY_SEAT_REFUSAL}'s, and a fallback to any other seat is not a pool that frees itself.
 */
const GONE_AUTHOR_PREFIX = String.raw`(?:no workspace labelled "[^"]+"; and the fallback "engineers": )?`;

/**
 * `<causeKey>: [<GONE_AUTHOR_PREFIX>]no engineer is idle ... (<every seat LOADED>)`, which is `route`'s refusal for an engineer order when the roster is simply full, with
 * `targetFor`'s second half when this tick had already spent its one spawn. ANCHORED AT BOTH ENDS and demanding at least one seat, every one of them
 * loaded: an idle, drained, skipped-for-B2, `unknown`, `absent` or `blocked` seat is not capacity, and a `; no spawn: ...` tail is a failed claim, a
 * B4 overlap or a refused prompt, each a fault with a cause of its own that this must not hide.
 */
export const CAPACITY_REFUSAL = new RegExp(String.raw`^(\S+): (${GONE_AUTHOR_PREFIX}no engineer is idle(?: and allowed to claim)? \(${LOADED_SEAT}(?:, ${LOADED_SEAT})*\)`
  + String.raw`(?:, and this tick has already started \d+ \(MAX_SPAWNS_PER_TICK is \d+\))?)$`);

/**
 * #4524: THE PHRASE THAT MAKES A B4 OVERLAP A WAIT. {@link spawnClaimability} writes it into the reason of a chairman row whose overlapping pull request is
 * in the merge queue, and {@link MERGE_QUEUE_WAIT_REFUSAL} reads it back, so the producer and the classifier share one string and cannot drift apart.
 */
export const MERGE_QUEUE_WAIT_PHRASE = "which is in the merge queue";

/**
 * The ledger of ended cycles, oldest first. A LINE THAT CANNOT BE PARSED IS A FAILED CYCLE, never a skipped
 * one: this file is what a retirement is argued from, and a corrupt line that vanished from the count would
 * let a run of clean ones bridge a failure nobody could read.
 * An unreadable line carries an empty `rows`, so it reads as a line with an account and not as a legacy one.
 * @param path the cycle ledger's path
 * @param read how the file is read, the real reader by default
 */
export function readSpareCycles(path: string, read: typeof readFileSync = readFileSync): SpareCycle[] {
  let text;
  try {
    text = String(read(path, "utf8"));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return [];
    throw err;
  }
  return text.split("\n").filter((line) => line.trim() !== "").map((line) => {
    try {
      return (JSON.parse(line) as SpareCycle);
    } catch {
      return { role: "?", row: null, at: 0, clean: false, rows: [], why: `unreadable ledger line: ${line.slice(0, 60)}` };
    }
  });
}

/**
 * Where the instance registry and the cycle ledger live: beside the delivery ledger, with the org's other state.
 * @param ledgerPath the delivery ledger's path
 */
export function sparePathsFrom(ledgerPath: string) {
  return { registry: `${dirname(ledgerPath)}/spare-instances.json`, cycles: `${dirname(ledgerPath)}/spare-cycles` };
}
