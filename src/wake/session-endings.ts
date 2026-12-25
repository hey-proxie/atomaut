import { readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { readReviewerRegistry } from "../work-gate/causes/org-health-reviewer-auth.ts";
import { REPO } from "../project/project-identity.ts";
import { rows } from "../plugins/rows.ts";
import { roleBriefPath } from "../project/project-roles.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { reviewerPathsFrom, type CheckoutDeps } from "./reviewer-tokens-and-checkouts.ts";
import { authorOf, deliver, isAbsent, readReviewerEndings, waitedFor } from "./fyi-queue.ts";
import { readSpareRegistry, type OrderClock } from "./fyi-delivery-and-limits.ts";
import type { SpareCycle } from "./fyi-delivery-and-limits.types.ts";
import { dropHandoffs, queueHandoff } from "./seat-reset.ts";
import { defaultGh, defaultRun } from "./exit-and-limits.ts";
import { HANDOFF_BATCH_BYTES, handoffBatches } from "../ticket-mode/seat-prompt/handoff-batch.ts";
export { HANDOFF_BATCH_BYTES, MAX_LISTED_DECISIONS, decisionHeader, handoffBatches, handoffOrder, targetLabelBytes } from "../ticket-mode/seat-prompt/handoff-batch.ts";
import { readTextIfPresent } from "./delivery-ledger.ts";
import { engineerRow, namedRefs, recordDrop } from "./dropped-orders.ts";
export { UNKNOWN_SESSION_MS, UNKNOWN_SINCE_FILE, dropUnknownHandoffs, namedRefs, recordDrop } from "./dropped-orders.ts";
export { NO_CLEAR_FIELD, WAKE_TTL_MS, endedRuns, escalatedKeys, ledgerLine, readLedger } from "./delivery-ledger.ts";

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
  for (const cycle of cycles) noteEnded(ended, cycle.role, Number(cycle.at));
  for (const ending of endings) noteEnded(ended, ending.session, Date.parse(ending.at));
  for (const registry of registries) forgetRestartedLabels(ended, registry);
  return ended;
}

function noteEnded(ended: Map<string, number>, label: unknown, at: number): void {
  if (typeof label !== "string" || label === "?" || !Number.isFinite(at)) return;
  if (at > (ended.get(label) ?? -Infinity)) ended.set(label, at);
}

function forgetRestartedLabels(ended: Map<string, number>, registry: Record<string, { spawnedAt: number; }>): void {
  Object.entries(registry).forEach(([label, started]) => {
    if (started.spawnedAt >= (ended.get(label) ?? Infinity)) ended.delete(label);
  });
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
  const holder = cachedHolder(deps.holder);
  const settled: string[] = [];
  const lines: string[] = [];
  for (const order of handoffs) recordResolution({ order, line: resolveHandoff(order, holder, deps), settled, lines });
  return { settled, lines };
}

function cachedHolder(lookup: (ref: number) => { open: boolean; sessions: string[]; } | null): (ref: number) => { open: boolean; sessions: string[]; } | null {
  const asked: Map<number, { open: boolean; sessions: string[]; } | null> = new Map();
  return (ref: number) => {
    if (!asked.has(ref)) asked.set(ref, lookup(ref));
    return asked.get(ref) ?? null;
  };
}

function resolveHandoff(order: Parameters<typeof settle>[0], holder: (ref: number) => { open: boolean; sessions: string[]; } | null, deps: EndedDeps): ReturnType<typeof settle> | null {
  const state = targetState(order.session, deps.agents, deps.ended);
  return state === "ended" ? settle(order, readdress(order, deps.agents, holder), deps)
    : state === "absent" ? settleOrphan(order, holder, deps) : null;
}

function recordResolution({ order, line, settled, lines }: { order: { id: string; }; line: ReturnType<typeof settle> | null; settled: string[]; lines: string[]; }): void {
  if (line === null) return;
  lines.push(line.said);
  if (line.done) settled.push(order.id);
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
  return firstLiveHolder({ order, author: authorOf(order.prompt), agents, holder, refs });
}

function firstLiveHolder({ order, author, agents, holder, refs }: { order: { session: string; }; author: string | null; agents: readonly { label: string; }[]; holder: (ref: number) => { open: boolean; sessions: string[]; } | null; refs: number[]; }): ReturnType<typeof readdress> {
  const seen: { author: string; ref: number; }[] = [];
  for (const ref of refs) {
    const decided = holderAtRef({ order, author, agents, holder, ref, seen });
    if (decided !== undefined) return decided;
  }
  return seen.length > 0 ? seen[0] : { none: true, looked: refs };
}

function holderAtRef({ order, author, agents, holder, ref, seen }: { order: { session: string; }; author: string | null; agents: readonly { label: string; }[]; holder: (ref: number) => { open: boolean; sessions: string[]; } | null; ref: number; seen: { author: string; ref: number; }[]; }): ReturnType<typeof readdress> | undefined {
  const facts = holder(ref);
  if (facts === null) return { unknown: `could not read who holds #${ref}` };
  const live = facts.open ? facts.sessions.filter((s) => s !== order.session && !isAbsent(s, agents)) : [];
  const to = live.find((s) => s !== author);
  if (to !== undefined) return { to, ref };
  if (live.length > 0 && seen.length === 0) seen.push({ author: (author as string), ref });
  return undefined;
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
  recordDrop(deps.queuePath, order, { reason: `target has no workspace and its row #${row} is closed`, write: deps.write, now });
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
  const gone = goneText(order, deps.ended, now);
  if ("unknown" in outcome) {
    return { done: false, said: `ENDED SESSION, ORDER KEPT ${order.id}: ${gone}; ${outcome.unknown}, so it is `
      + "neither re-addressed nor dropped and is asked again next tick.\n" };
  }
  if ("to" in outcome) return reroutedOrder({ order, outcome, gone, deps, now });
  if ("author" in outcome) return droppedForAuthor({ order, outcome, gone, deps, now });
  return droppedUnnamed({ order, outcome, gone, deps, now });
}

function goneText(order: { id: string; session: string; prompt: string; queuedAt?: number; }, ended: ReadonlyMap<string, number>, now: number): string {
  const author = authorOf(order.prompt);
  return `"${order.session}" has ENDED (torn down ${new Date(ended.get(order.session) ?? 0).toISOString()}), `
    + `so order ${order.id}${author === null ? "" : ` from "${author}"`} (waited ${waitedFor(now - Number(order.queuedAt ?? now))}) has no addressee`;
}

function reroutedOrder({ order, outcome, gone, deps, now }: { order: Parameters<typeof settle>[0]; outcome: { to: string; ref: number; }; gone: string; deps: EndedDeps; now: number; }): ReturnType<typeof settle> {
  const entry = queueHandoff(deps.queuePath, { session: outcome.to, decision: order.decision === true, fyi: order.fyi === true,
    prompt: `${order.prompt}\n\n(Re-addressed by the tick: this was written for "${order.session}", which has ended. `
      + `You hold #${outcome.ref}, which it names.)`, now: Number(order.queuedAt ?? now), write: deps.write });
  recordDrop(deps.queuePath, order, { reason: `target ended; re-addressed to the holder of #${outcome.ref}`,
    reroutedTo: outcome.to, write: deps.write, now });
  return { done: true, said: `RE-ADDRESSED ${order.id}: ${gone}. #${outcome.ref} is held by live "${outcome.to}", `
    + `so it now waits there as ${entry.id}.\n` };
}

function droppedForAuthor({ order, outcome, gone, deps, now }: { order: Parameters<typeof settle>[0]; outcome: { author: string; ref: number; }; gone: string; deps: EndedDeps; now: number; }): ReturnType<typeof settle> {
  recordDrop(deps.queuePath, order, { reason: `target ended; the only live holder of #${outcome.ref} is its own author "${outcome.author}"`, write: deps.write, now });
  return { done: true, said: `DROPPED ${order.id}: ${gone}, and the only live holder of #${outcome.ref} is "${outcome.author}", `
    + "who wrote it. An author is not told what it wrote; it is retired with a record (`dropped`, carrying its text).\n" };
}

function droppedUnnamed({ order, outcome, gone, deps, now }: { order: Parameters<typeof settle>[0]; outcome: { looked: number[]; }; gone: string; deps: EndedDeps; now: number; }): ReturnType<typeof settle> {
  const named = outcome.looked.length === 0 ? "names no row or pull request"
    : `names ${outcome.looked.map((n) => `#${n}`).join(", ")}, none open and held by a live session`;
  recordDrop(deps.queuePath, order, { reason: `target ended; the order ${named}`, write: deps.write, now });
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
    return holderOfIssue(rows().issueStateAndLabelsOf({ repo: REPO, number: ref, run }));
  } catch {
    return null;
  }
}

function holderOfIssue(read: { open: boolean; labels: string[]; } | null): { open: boolean; sessions: string[]; } {
  if (read === null) return { open: false, sessions: [] };
  const sessions = read.labels.filter((label) => label.startsWith(SESSION_PREFIX))
    .map((label) => label.slice(SESSION_PREFIX.length)).sort();
  return { open: read.open, sessions };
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

type DeliverDeps = {
          run?: (args: string[]) => string; queuePath?: string; drop?: typeof dropHandoffs;
          now?: number; budget?: number; unavailable?: (label: string) => string | null;
          sleep?: (ms: number) => void; contextRoot?: string; checkout?: CheckoutDeps; clock?: OrderClock;
          goneSeats?: ReadonlyMap<string, string>; session?: string;
      };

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
 * @param seats who may be handed one
 * @param seats.agents the seats, each with its label and live status
 * @param seats.roster the org's roster of seats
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
export function deliverHandoffs(handoffs: { id: string; session: string; prompt: string; queuedAt?: number; decision?: boolean; }[], { agents, roster }: { agents: { label: string; status: string; }[]; roster: string[]; },
  { run = defaultRun, queuePath, drop = dropHandoffs, now = Date.now(),
    budget = HANDOFF_BATCH_BYTES, unavailable, sleep, contextRoot, checkout, clock, goneSeats, session }: DeliverDeps = {}): { sent: string[]; refused: string[]; settled: string[]; goneSeats: Map<string, string>; ids: string[]; busied: Set<string>; } {
  const batches = handoffBatches(handoffs, { now, budget, roster });
  const landed: string[] = [];
  const { sent, refused, settled, goneSeats: gone } = deliver(batches, { agents, roster }, { run, record: (key) => landed.push(key), unavailable, sleep, contextRoot, checkout, clock, goneSeats, session });
  const delivered = deliveredBatches(batches, landed);
  const ids = delivered.flatMap((b) => b.ids);
  if (queuePath) drop(queuePath, ids);
  return { sent, refused, settled, goneSeats: gone, ids, busied: new Set(delivered.map((b) => b.session)) };
}

function deliveredBatches(batches: ReturnType<typeof handoffBatches>, landed: string[]): ReturnType<typeof handoffBatches> {
  const done = new Set(landed);
  return batches.filter((b) => done.has(b.causeKey));
}


/**
 * The one engineer brief, from the repository root: general lessons, the acceptance standard, the resource ban.
 * A FUNCTION AND NOT A CONSTANT (HEY-104): its path comes from the project's declaration, which a ticket-only host does not have, so a constant threw when `seat-drain.ts` was imported there.
 */
export const engineerBrief = (): string => roleBriefPath("engineer.md").relative;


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
  const text = readTextIfPresent(path, read);
  if (text === null) return [];
  return text.split("\n").filter((line) => line.trim() !== "").map((line) => parseSpareCycle(line));
}

function parseSpareCycle(line: string): SpareCycle {
  try {
    return (JSON.parse(line) as SpareCycle);
  } catch {
    return { role: "?", row: null, at: 0, clean: false, rows: [], why: `unreadable ledger line: ${line.slice(0, 60)}` };
  }
}

/**
 * Where the instance registry and the cycle ledger live: beside the delivery ledger, with the org's other state.
 * @param ledgerPath the delivery ledger's path
 */
export function sparePathsFrom(ledgerPath: string) {
  return { registry: `${dirname(ledgerPath)}/spare-instances.json`, cycles: `${dirname(ledgerPath)}/spare-cycles` };
}
