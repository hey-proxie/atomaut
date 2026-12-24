/**
 * The handoff queue a prompt falls back to (HEY-91): the orders queued for a session that cannot take one now, the lead seat that reads it, and what is waiting.
 *
 * Moved, unchanged, from `wake/seat-reset.ts` and `wake/fyi-queue.ts`, so that `prompt-session.ts` and the chairman's `converse.ts` reach no row-mode module; `dropHandoffs`, the drop of what was delivered, followed it (HEY-129). Row mode (`wake/seat-reset.ts`, `wake/fyi-queue.ts`) imports it back and re-exports what its own importers still name.
 *
 * @module
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { stateEntryPath } from "../../host/host-config.ts";
import { flagValue } from "../../lib/cli-flags.ts";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "../../project/project-config.ts";
import { roleBriefPath } from "../../project/project-roles.ts";

/**
 * HOW LONG AN FYI WAITS FOR A REAL ORDER BEFORE IT IS DROPPED (chairman, 2026-10-04, #3562): an order that asks nothing of a lead seat never wakes
 * or clears it, so it waits for the seat's next real order and rides in it. A status notice says what was true when it was sent, and a reader who
 * meets it hours later and acts on it acts on a morning that has turned over -- the failure the clear used to prevent for free.
 *
 * AN UNMEASURED STARTING CONSTANT, twice {@link HANDOFF_STALE_MS} because that bound is for an order someone is WAITING on, and nobody waits on an FYI;
 * the busiest seats get a real order every few minutes, so a notice that outlives four hours belongs to a seat nothing is asking anything of.
 * WOULD CHANGE ON: a reading of how long an FYI waited before it rode, from the `RODE` lines the tick prints. Moving it is this one line.
 */
export const FYI_STALE_MS = 4 * 60 * 60 * 1000;

/**
 * The file `prompt-session.ts` leaves an undelivered order in, beside the ledger.
 *
 * THE NAME IS THE JOIN. `work-gate.ts` and this file knew nothing of `prompt-session.ts` until this
 * constant, which is what #1966's open-check greps for -- so the string is in code that runs rather than
 * in a comment that could rot away from it.
 */
export const HANDOFF_QUEUE_FILE = "prompt-session-handoffs";

/**
 * After this long unclaimed, a queued order is named on every tick.
 *
 * NOT A DEADLINE AND NOT A DROP. A target that never becomes free -- a session herdr reports `unknown`,
 * a label that exists and is never started -- would otherwise hold an order in silence, which is exactly
 * the failure this queue removes, only moved. Two hours matches `JUDGMENT_TTL_MS` and `MAX_DELIVERIES`'s
 * own reasoning: long enough to survive a restart or a slow review, short enough to reach somebody still
 * awake.
 */
export const HANDOFF_STALE_MS = 2 * 60 * 60 * 1000;

/**
 * Every order still waiting in the queue: the file REPLAYED IN ORDER, not filtered.
 *
 * THE FILE IS A LOG AND THIS IS ITS FOLD, which is what lets {@link dropHandoffs} append instead of
 * rewrite. A `{delivered: id}` line retires the orders seen BEFORE it and nothing after it -- so the same
 * order queued again after it was delivered is live again, which it must be: `handoffId` is a hash of the
 * target and the text, so an author who sends the same words twice a day apart sends the same id twice,
 * and a set of retired ids consulted out of order would swallow the second one in silence. That is this
 * row's own defect wearing a different hat, which is why the fold is ordered rather than two passes.
 *
 * A MALFORMED LINE THROWS, exactly as `parseOrders` does for the gate's own orders and for its reason: a
 * skipped order is the defect this whole file exists to remove, and an order this script cannot read is
 * still an order somebody is waiting on. The throw reaches `work-tick`, which prints it and exits
 * non-zero, so a corrupt queue is loud within one tick rather than quietly short a prompt.
 *
 * A missing file is an empty queue; an unreadable one is NOT (`readLedger`'s rule, same reason).
 *
 * The first line of an id sets its `queuedAt`, since the age that matters is how long the order has waited. A declared decision is never lost to an earlier duplicate, because the id hashes the target and the text and not the declaration.
 * @param path the queue file, a log of orders and the lines that retire them
 * @param read the file reader, `readFileSync` unless a test gives one
 */
export function readHandoffs(path: string, read: (p: any, enc: any) => any = readFileSync): { id: string; session: string; prompt: string; queuedAt: number; decision?: boolean; fyi?: boolean; }[] {
  const raw = queueText(path, read);
  const byId: Map<string, QueuedLine> = new Map();
  for (const line of raw.split("\n")) foldHandoffLine(byId, line);
  return [...byId.values()];
}

function queueText(path: string, read: (p: string, enc: BufferEncoding) => unknown): string {
  try {
    return String(read(path, "utf8"));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return "";
    throw err;
  }
}

function foldHandoffLine(byId: Map<string, QueuedLine>, line: string): void {
  const text = line.trim();
  if (!text) return;
  const entry = JSON.parse(text);
  if (retireByLine(byId, entry)) return;
  requireQueuedFields(entry, text);
  const first = byId.get(entry.id);
  if (!first) byId.set(entry.id, entry);
  else if (declaresDecision(entry) && !declaresDecision(first)) {
    byId.set(entry.id, { ...first, decision: true, fyi: false });
  }
}

function retireByLine(byId: Map<string, QueuedLine>, entry: unknown): boolean {
  const retired = deliveredId(entry) ?? droppedId(entry);
  if (retired === null) return false;
  byId.delete(retired);
  return true;
}

function requireQueuedFields(entry: { id?: unknown; session?: unknown; prompt?: unknown }, text: string): void {
  if (typeof entry.id !== "string" || typeof entry.session !== "string"
    || typeof entry.prompt !== "string") {
    throw new Error(`wake: queued order is missing id/session/prompt: ${text.slice(0, 120)}`);
  }
}

type QueuedLine = { id: string; session: string; prompt: string; queuedAt: number; decision?: boolean; fyi?: boolean; };

/**
 * WHAT IS ALREADY WAITING, PER TARGET -- the reading this row was filed for.
 *
 * `staleHandoffs` above names individual orders once they pass two hours, and that is the wrong shape for
 * the failure that actually happened: 57 orders for ONE session print 57 lines that say nothing about the
 * one fact worth knowing, which is that a single inbox has stalled and how long ago it stalled. An
 * aggregate per target is a sentence a reader can act on; a list of ids is a list of ids.
 *
 * WORST FIRST, then by name. A tick's output is read by whoever is passing, and the session whose oldest
 * order has waited longest is the one to look at; ordering by name would bury a 10-hour backlog under a
 * two-minute one. The name tie-break is there so the same queue prints the same way twice -- a report
 * that reorders itself between ticks cannot be diffed, and `route`'s own comment makes the same argument
 * about picks that cannot be reproduced.
 *
 * `decisions` IS HOW MANY OF THEM DECLARE THEY ASK FOR AN ANSWER (#2222) -- the queue read for what is
 * OWED rather than only how deep it is. It counts DECLARATIONS and nothing else: an undeclared order is
 * FYI ({@link declaresDecision}), so this is a floor on what is owed, never a count of it.
 * @param handoffs the queued orders, as {@link readHandoffs} returns them
 * @param now the time the waits are measured to, `Date.now()` by default
 */
export function handoffBacklog(handoffs: readonly { session: string; queuedAt?: number; decision?: boolean; }[], now: number = Date.now()): { session: string; waiting: number; oldestMs: number; stale: number; decisions: number; }[] {
  const bySession: Map<string, BacklogRow> = new Map();
  for (const handoff of handoffs) addToBacklog(bySession, handoff, now);
  return [...bySession.values()]
    .sort((a, b) => b.oldestMs - a.oldestMs || a.session.localeCompare(b.session));
}

type BacklogRow = { session: string; waiting: number; oldestMs: number; stale: number; decisions: number; };

function addToBacklog(bySession: Map<string, BacklogRow>, handoff: { session: string; queuedAt?: number; decision?: boolean; }, now: number): void {
  const waited = Math.max(0, now - Number(handoff.queuedAt ?? now));
  const row = bySession.get(handoff.session)
    ?? { session: handoff.session, waiting: 0, oldestMs: 0, stale: 0, decisions: 0 };
  row.waiting += 1;
  if (declaresDecision(handoff)) row.decisions += 1;
  row.oldestMs = Math.max(row.oldestMs, waited);
  if (waited >= HANDOFF_STALE_MS) row.stale += 1;
  bySession.set(handoff.session, row);
}

/**
 * DID THE SENDER DECLARE THAT THIS ORDER ASKS FOR AN ANSWER (#2222)?
 *
 * ONLY A LITERAL `true` COUNTS, and an order with no field -- one written before the flag existed, or by a
 * sender that never adopted it -- is FYI. That default is the row's own ruling: refusing an undeclared
 * order would block every sender until all of them had adopted the flag, which is how a protocol change
 * strands the queue it was meant to fix. The default is stated to the reader ({@link decisionHeader}) so
 * it is never a silent one.
 * @param order the queued order as read, or any value
 */
export function declaresDecision(order: unknown): boolean {
  return (order as any)?.decision === true;
}

/**
 * A DELIVERY IS A LINE OF ITS OWN, NEVER THE ABSENCE OF ONE. See {@link dropHandoffs}.
 * @param entry the queue line, as parsed
 *  @returns the id this line retires, or `null` if it queues one
 */
export function deliveredId(entry: unknown): string | null {
  const id = (entry as any)?.delivered;
  return typeof id === "string" ? id : null;
}

/**
 * A DROP IS A LINE OF ITS OWN TOO, AND IT IS NOT A DELIVERY (#2459). See {@link recordDrop}.
 * @param entry the queue line, as parsed
 *  @returns the id this line retires as DROPPED, or `null`
 */
export function droppedId(entry: unknown): string | null {
  const id = (entry as any)?.dropped;
  return typeof id === "string" ? id : null;
}

/**
 * Leave an order for the next tick to deliver. Returns the entry, so the caller can name it to its user.
 *
 * APPEND, NEVER READ-MODIFY-WRITE, because the writers are authors' terminals and there is no lock: a
 * short `O_APPEND` write is atomic, and two authors queueing at once both land. Duplicates are collapsed
 * on READ by `handoffId`, which is the same answer without the race.
 *
 * `decision` IS THE SENDER'S DECLARATION (#2222): `true` says this order asks its reader for an answer.
 * It is written on EVERY entry, `false` included, so the queue can be read for decisions owed
 * ({@link handoffBacklog}) rather than inferred from prose. An entry written before the field existed has
 * none, and {@link declaresDecision} reads that as FYI -- the stated default, not a silent one.
 *
 *
 * `fyi` (#3562) says the sender HELD this order at write time because it asks nothing of a lead seat ({@link holdsAsFyi}): it is written on every entry, `false`
 * included, and an entry written before the field existed has none and is delivered as it always was -- an order queued before this shipped is never held or expired by it.
 * @param path the queue file the order is appended to
 * @param order the order and how it is written
 * @param order.session the session the order is for
 * @param order.prompt the words sent to it
 * @param order.decision whether it asks its reader for an answer, `false` by default
 * @param order.fyi whether the sender held it as an FYI, `false` by default
 * @param order.now the time it was queued, `Date.now()` by default
 * @param order.write the file writer, `writeFileSync` unless a test gives one
 * @param order.mkdir the directory maker, `mkdirSync` unless a test gives one
 * @param order.resume whether it re-sends an order a restart killed: it is delivered as a plain prompt and never behind a `/clear`
 */
export function queueHandoff(path: string, { session, prompt, decision = false, fyi = false, now = Date.now(),
  write = writeFileSync, mkdir = mkdirSync, resume = false }: {
        session: string; prompt: string; decision?: boolean; fyi?: boolean; now?: number; resume?: boolean;
        write?: typeof writeFileSync; mkdir?: typeof mkdirSync;
    }) {
  const entry = { id: handoffId(session, prompt), session, prompt, queuedAt: now, decision, fyi, ...(resume ? { resume: true } : {}) };
  mkdir(dirname(path), { recursive: true });
  write(path, `${JSON.stringify(entry)}\n`, { flag: "a" });
  return entry;
}

/**
 * Retire the orders that landed, by APPENDING that they landed.
 *
 * NO WRITER IN THIS FILE EVER REMOVES A LINE ANOTHER WRITER WROTE, and that is the whole rule. This used
 * to re-read the queue and rewrite it without the delivered ids, which is a read-then-write with no lock
 * against `queueHandoff`'s append: an author appending between the read and the write lost that append
 * outright. #2009's reviewer reproduced it against the committed function -- injecting an append into the
 * write callback left the final queue EMPTY and the concurrent order gone. The comment there conceded the
 * window and argued the loss was visible and re-sendable; IT IS NEITHER. `prompt-session.ts` has by then
 * printed `QUEUED <id>` and `DO NOT RETRY` to the only process that holds a copy, so the author believes
 * the order is held, does not re-send by design, and nothing anywhere ever says otherwise. A queue whose
 * whole purpose is that an order survives to the next tick cannot have a path that silently deletes one.
 *
 * SO THE DELIVERY IS A LINE, NOT AN ERASURE. Both writers now only ever `O_APPEND`, which is atomic for a
 * short write, so the race has no losing side left to have -- not a smaller window, no window. {@link
 * readHandoffs} folds the log in order and a `{delivered: id}` line retires what precedes it.
 *
 * THE FILE THEREFORE GROWS AND IS NEVER COMPACTED, deliberately, and that is the trade this makes in the
 * open: compaction is a rewrite, and a rewrite is the very window just removed. It is also the ledger's
 * own bargain ten screens down -- `record` appends forever and `readLedger` ages lines out on read,
 * without this file ever having wanted a compactor. A queued order is written only when `prompt:session`
 * is refused, which happens a handful of times a day at a few KB each; losing an order is silent and
 * unrecoverable, while a file that is larger than it needs to be is neither.
 * @param path the queue file, which only ever gains lines
 * @param ids the ids of the orders that landed
 * @param options the file writer and the time, both optional
 * @param options.write the file writer, `writeFileSync` unless a test gives one
 * @param options.now the time of the delivery, `Date.now()` by default
 */
export function dropHandoffs(path: string, ids: readonly string[], { write = writeFileSync, now = Date.now() }: { write?: typeof writeFileSync; now?: number; } = {}) {
  if (ids.length === 0) return;
  const lines = [...new Set(ids)].map((id) => `${JSON.stringify({ delivered: id, at: now })}\n`).join("");
  write(path, lines, { flag: "a" });
}

/**
 * THE IDENTITY OF AN AUTHORED ORDER, and it is deliberately NOT a `causeKey`.
 *
 * A causeKey is derived from GitHub so that an unchanged world produces an unchanged key and the ledger
 * can stay quiet. Nothing about an author's prompt is in GitHub, so there is nothing to derive it from
 * but the order itself: the TARGET and the TEXT. Two calls that would send the same words to the same
 * session are the same order -- an author who ran the command twice because the first printed a refusal
 * leaves one queued order, not two -- and anything else about it differs.
 *
 * DELIVERY IS THE END OF IT, WHICH IS WHY THIS NEEDS NO TTL, NO RUN AND NO `MAX_DELIVERIES`. Those exist
 * because a derived cause stays true after it has been answered and must be re-offered, then eventually
 * capped. An authored order is answered by being delivered once; the queue drops it, and no mechanism has
 * to decide when it stopped being true.
 * @param session the session the order is for
 * @param prompt the words of the order
 */
export function handoffId(session: string, prompt: string): string {
  return `handoff/${session}/${createHash("sha256").update(prompt).digest("hex").slice(0, 8)}`;
}

export function handoffQueuePath(ledgerPath: string): string {
  return `${dirname(ledgerPath)}/${HANDOFF_QUEUE_FILE}`;
}

/**
 * IS THIS ADDRESS A LEAD SEAT -- a roster role that is not an engineer (`ceo`, `product-manager`, `orchestrator`, `liaison`)? Read from the file,
 * as {@link isPersistentRole} is, so a role added there is covered with no edit here. AN ENGINEER AND A REVIEWER ARE NOT: an unflagged
 * `prompt:session` to `reviewer-<n>` is the re-review request the routing rule tells an author to send after a push, and holding it as an FYI
 * would stall the one order that seat exists to receive.
 * @param label the seat address, checked against the roster
 *  @param [path] the roster file, for a test
 */
export function isLeadSeat(label: string, path: string | URL = sessionsFile()) {
  const { live } = (JSON.parse(readFileSync(path, "utf8")) as { live: { name: string, role: string, family?: object }[] });
  return live.some((s) => s.name === label && s.role !== "engineer" && s.family === undefined);
}

/** The roster a ticket-only host uses, shipped with the tool: such a host has no project to hold one (HEY-104). */
const TICKET_HOST_ROSTER = fileURLToPath(new URL("../liaison/sessions.json", import.meta.url));

/**
 * The roster file the seat questions of this process read: the project's `sessions.json`, or on a ticket-only host (its checkout is the blank {@link TICKET_ONLY_CHECKOUT}) the roster the tool ships.
 *
 * A FUNCTION AND NOT A CONSTANT (HEY-104): the project's path is read from its declaration, and a ticket-only host has none, so a constant made `prompt-session.ts` and the listener's real queue
 * throw `ProjectDeclarationRefusal` when they were imported. Every default parameter that names it calls it per call, so a project host reads exactly the file it read before.
 */
export function sessionsFile(): string {
  return HOME_CHECKOUT === TICKET_ONLY_CHECKOUT ? TICKET_HOST_ROSTER : roleBriefPath("sessions.json").absolute;
}

/**
 * Where the ledger lives for this invocation -- one definition, because `work-tick.ts` has to resolve
 * the same queue from the same `--ledger` it passes through to this script.
 * @param argv the command's arguments
 */
export function ledgerPathFrom(argv: string[]): string {
  return flagValue(argv, "ledger") ?? stateEntryPath("wake-ledger");
}

/**
 * HOW LONG SOMETHING HAS WAITED, in one dialect, because two would be read side by side.
 *
 * Minutes under the hour and hours with one decimal above it -- and the minutes branch is the wording
 * {@link handoffOrder} has always used, kept to the letter so the two are the same sentence rather than
 * two sentences that happen to agree. A queue measured in minutes was the case #1966 designed for; one
 * measured in hours is the case this row was filed on, and "587 minute(s)" is a number a reader has to
 * do arithmetic on before it means anything.
 * @param ms the wait, in milliseconds
 */
export function waitedFor(ms: number): string {
  const safe = Math.max(0, ms);
  if (safe < 60 * 60_000) return `${Math.round(safe / 60_000)} minute(s)`;
  return `${(safe / 3_600_000).toFixed(1)}h`;
}
