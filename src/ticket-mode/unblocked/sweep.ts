// @ts-check
/**
 * A ticket whose blockers are all done is queued by itself, and listed when it is not (HEY-171).
 *
 * On 2026-12-17 A11-666 and A11-667 merged, and A11-669, which they block, sat unqueued for over an hour: nothing queues a ticket that is not on the board when its last blocker completes, and nothing listed it. This pass runs once for each
 * tracker refresh, among the board's signals (`board-signals/sweep.ts`). `detect.ts` holds its decisions and `store.ts` what it has seen; this file reads the tracker and the queue, asks them, and acts:
 *   - a ticket filed for this board (it carries the instance's ticket label, in Backlog or Todo) that the pass SAW BLOCKED and now sees with every blocker done is QUEUED, on the saved choice and planned first, as a person's Queue does it, unless
 *     a person parked it (`do not queue`, taken off the queue by hand, left to a person by its last run, held by another instance). It is logged `queued by=board reason=unblocked`;
 *   - a ticket with every blocker done that is neither queued nor running for more than 15 minutes is an `unblocked-idle` signal of `needs_attention`, with why.
 * A finding the filing pass parked (HEY-324) is neither queued nor listed here: its chain's line lists it.
 * The tracker is asked at most every five minutes (`labelled`, one paged read, then `blockers`, one batch read), and at once when a pull request merged since. The idle fill's daily cap and idle-slot rule do not apply: the ticket waited on its blockers only.
 *
 * The pass also lists the blockers of waiting tickets that nobody is working on (`dead-blockers/sweep.ts`, HEY-263), under the same source. The two halves fail apart: the one that fails keeps its last list.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import type { Blocker, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { findingKeys, parkedKeys } from "../board-filing/descent/chains.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { DEAD_BLOCKER_TARGET } from "../dead-blockers/detect.ts";
import { syncDeadBlockers } from "../dead-blockers/sweep.ts";
import { firstLine } from "../dependency-updates/context.ts";
import { DO_NOT_QUEUE } from "../idle-fill/detect.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { find } from "../queue/queue-entries-and-outcomes.ts";
import { leftToAPersonBy, markQueuedBy } from "../queue/run-log.ts";
import type { QueuedOrigin } from "../queue/run-log.types.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { claimantOf } from "../settings/instance-identity.ts";
import { isInWork, takenState } from "../ticket-picking/pick-taken.ts";
import { idleTooLong, observe, queued, READ_EVERY_MS } from "./detect.ts";
import type { IdleTicket, Listed, Reading } from "./detect.types.ts";
import { load, save } from "./store.ts";
import type { Memory, SyncHalves } from "./sweep.types.ts";

/** Who the board says queued a run it added because its blockers are done. */
export const UNBLOCKED_ORIGIN: QueuedOrigin = { by: "board", reason: "unblocked" };

/** What the queue's answer is when the board was given no way to queue by itself. */
const NO_WAY = "this board has no way to queue by itself";

/**
 * The source of the board's signals that queues a ticket whose last blocker is done, lists one that waits, and lists the blockers nobody is working on: see the header. A read that fails is said once and tried again at the next refresh. Any
 * other failure of either half is thrown once both have run and what succeeded is written.
 * @param context the pool
 */
export async function syncUnblocked(context: PoolContext): Promise<void> {
  const unblocked = await attemptAsync(() => unblockedSignals(context));
  const dead = await attemptAsync(() => syncDeadBlockers(context));
  write(context, { unblocked: unblocked.ok ? unblocked.value : null, dead: dead.ok ? dead.value : null });
  if (!unblocked.ok && !dead.ok) log(`dead blockers: failed too: ${firstLine(dead.error)}`);
  if (!unblocked.ok) throw unblocked.error;
  if (!dead.ok) throw dead.error;
}

/**
 * The `unblocked` half: queue what is to be queued, and give the `unblocked-idle` signals. An instance with no ticket label has none.
 * @param context the pool
 */
async function unblockedSignals(context: PoolContext): Promise<BoardSignal[]> {
  if (ticketLabelOf(context) === null || context.source.labelled === undefined || context.source.blockers === undefined) return [];
  const memory = memoryOf(context);
  if (isReadDue(context, memory)) await readAndAct(context, memory);
  return signalsOf(context, memory);
}

/**
 * Whether the tracker is to be read now: it never was, five minutes have passed, or a pull request merged since.
 * @param context the pool
 * @param memory what the sweep remembers
 */
function isReadDue(context: PoolContext, memory: Memory): boolean {
  const merges = Object.values(context.store.get().runLog ?? {}).flatMap((events) => events.flatMap((event) => (event.kind === "merged" ? [event.at] : [])));
  return memory.readAt === null || context.now() - memory.readAt >= READ_EVERY_MS || merges.some((at) => at > (memory.readAt ?? 0));
}

/**
 * Read the tracker, queue the tickets to queue, and keep what is seen. A read that fails leaves what was seen as it was.
 * @param context the pool
 * @param memory what the sweep remembers
 */
async function readAndAct(context: PoolContext, memory: Memory): Promise<void> {
  const reading = await attemptAsync(() => readTracker(context, memory));
  if (!reading.ok) return readMissed(context, { key: "unblocked", service: "linear", words: `unblocked: the tracker could not be read (${firstLine(reading.error)}); it tries again at the next refresh`, undone: "the lists of blocked tickets stand as they were", everyMs: READ_EVERY_MS });
  readAnswered(context, "unblocked");
  for (const key of reading.value.toQueue) await queueOne(context, memory, key);
  save(context.settings.stateDir, memory.seen);
}

/**
 * Read the tickets the tracker lists with the label, their blockers and who holds each, decide on them (`observe`), and keep what is seen. THROWS when the tracker cannot be asked, and keeps nothing.
 * @param context the pool
 * @param memory what the sweep remembers
 */
async function readTracker(context: PoolContext, memory: Memory): Promise<Reading> {
  const at = context.now();
  const label = ticketLabelOf(context) ?? "";
  const listed = await readListed(context, label);
  const onBoard = new Set(context.store.get().entries.map(({ ticket }) => ticket.key));
  const reading = observe(memory.seen, { listed, onBoard, label }, at);
  const held = await heldBy(context, listed.map(({ ticket }) => ticket).filter((ticket) => isInWork(ticket, context.settings.takenStates)));
  remember(memory, { seen: reading.seen, readAt: at, listed: new Map(listed.map((each) => [each.ticket.key, each])), heldBy: held });
  return reading;
}

/**
 * The tickets the tracker lists with the label, with the tickets that block each, in one batch. THROWS when the tracker cannot be asked.
 * @param context the pool
 * @param label the instance's ticket label
 */
async function readListed(context: PoolContext, label: string): Promise<Listed[]> {
  const tickets = (await context.source.labelled?.(label)) ?? [];
  const blockers: ReadonlyMap<string, readonly Blocker[]> = tickets.length === 0 ? new Map() : ((await context.source.blockers?.(tickets.map(({ key }) => key))) ?? new Map());
  return tickets.map((ticket) => ({ ticket, blockers: blockers.get(ticket.key) ?? [] }));
}

/**
 * For each of `tickets` that another instance holds, the instance's name. A claim that cannot be read THROWS, and the pass queues nothing.
 * @param context the pool
 * @param tickets the tickets in a state another instance could hold them in
 */
async function heldBy(context: PoolContext, tickets: readonly Ticket[]): Promise<ReadonlyMap<string, string>> {
  if (context.source.claims === undefined || tickets.length === 0) return new Map();
  const claims = await context.source.claims(tickets.map(({ key }) => key));
  const self = claimantOf(context.settings);
  const others = tickets.filter((ticket) => takenState(ticket, { takenStates: context.settings.takenStates, claimant: claims.get(ticket.key), self }) !== null);
  return new Map(others.map((ticket) => [ticket.key, claims.get(ticket.key) ?? ""]));
}

/**
 * Queue `key`'s ticket, now that its blockers are done, unless a person parked it: through the board's checked queue add, on the saved choice, planned first, and mark the run the board's. A refusal is kept for the signal and said once, and the
 * ticket stays seen blocked, so the next reading tries again.
 * @param context the pool
 * @param memory what the sweep remembers
 * @param key the ticket's key
 */
async function queueOne(context: PoolContext, memory: Memory, key: string): Promise<void> {
  if (parkedKeys(context.settings.stateDir).has(key) || parkedBecause(context, memory, key) !== null) return;
  const asked = await attemptAsync(() => askQueue(context, key));
  const refusal = asked.ok ? asked.value : firstLine(asked.error);
  if (refusal === null) markQueued(context, memory, key);
  else refuse(memory, key, refusal);
}

/**
 * Ask the board to queue `key`'s ticket as a person's Queue does: on the saved choice, planned first. The sentence the queue refused it with, or null when it queued it. THROWS where the queue add does.
 * @param context the pool
 * @param key the ticket's key
 */
async function askQueue(context: PoolContext, key: string): Promise<string | null> {
  const { queueWritten, runChoice } = context.deps;
  if (queueWritten === undefined || runChoice === undefined) return NO_WAY;
  const answer = await queueWritten([key], { ...runChoice(), plan: true }, () => true);
  return "refused" in answer ? answer.refused : null;
}

/**
 * Mark `key`'s run as the board's, forget that the ticket waited, and say so.
 * @param context the pool
 * @param memory what the sweep remembers
 * @param key the ticket's key
 */
function markQueued(context: PoolContext, memory: Memory, key: string): void {
  const findings = findingKeys(context.settings.stateDir, context.store.get().entries);
  context.store.set(markQueuedBy(context.store.get(), [key], { ...UNBLOCKED_ORIGIN, findings }));
  memory.refused.delete(key);
  remember(memory, { seen: queued(memory.seen, key) });
  log(`${key}: queued by=${UNBLOCKED_ORIGIN.by} reason=${UNBLOCKED_ORIGIN.reason}: its blockers ${blockerKeys(memory, key)} are all done`);
}

/**
 * Keep the queue's refusal of `key`'s ticket, and say it once.
 * @param memory what the sweep remembers
 * @param key the ticket's key
 * @param sentence the queue's refusal
 */
function refuse(memory: Memory, key: string, sentence: string): void {
  memory.refused.set(key, sentence);
  sayOnce(memory, `${key}: its blockers ${blockerKeys(memory, key)} are all done, but the board could not queue it: ${sentence}`);
}

/**
 * The `unblocked-idle` signals: one for each ticket that has stood with every blocker done, and on no queue, for more than 15 minutes, as the last read saw it.
 * @param context the pool
 * @param memory what the sweep remembers
 */
function signalsOf(context: PoolContext, memory: Memory): BoardSignal[] {
  const queue = context.store.get();
  const parked = parkedKeys(context.settings.stateDir);
  const waiting = idleTooLong(memory.seen, context.now()).filter(({ key }) => find(queue, key) === undefined && !parked.has(key));
  return waiting.map(({ key, since }) => ({ kind: "unblocked-idle", key, since, target: key, reason: reasonOf(context, memory, { key, since }), act: `queue(keys: ["${key}"]) starts it; leave it if it was parked on purpose` }));
}

/**
 * Why `key`'s ticket is listed: its blockers are done and it has sat unqueued since `since`, and who parked it or what the queue refused it with.
 * @param context the pool
 * @param memory what the sweep remembers
 * @param idle the ticket's key and when it was first seen so (ms)
 */
function reasonOf(context: PoolContext, memory: Memory, idle: IdleTicket): string {
  const { key, since } = idle;
  const parked = parkedBecause(context, memory, key);
  const refused = memory.refused.get(key);
  const why = parked === null ? "" : `; a person parked it (${parked})`;
  const asked = refused === undefined ? "" : `; the queue refused it: ${refused}`;
  return `its blockers ${blockerKeys(memory, key)} are all done and it has sat unqueued since ${new Date(since).toISOString().slice(11, 16)}Z${why}${asked}`;
}

/**
 * Why a person parked `key`'s ticket, or null when none did: the label `do not queue`, a last run left to a person (taken off the queue by hand, or ended `needs-human`), or another instance holding it.
 * @param context the pool
 * @param memory what the sweep remembers
 * @param key the ticket's key
 */
function parkedBecause(context: PoolContext, memory: Memory, key: string): string | null {
  const names = (memory.listed.get(key)?.ticket.labels ?? []).map(({ name }) => name.trim().toLowerCase());
  if (names.includes(DO_NOT_QUEUE)) return `it carries the label ${DO_NOT_QUEUE}`;
  const left = leftToAPersonBy(context.store.get(), key);
  if (left !== null) return left === "removed" ? "a person took it off the queue" : "its last run ended needs-human";
  const holder = memory.heldBy.get(key);
  return holder === undefined ? null : `${holder} holds it`;
}

/**
 * The blockers of `key`'s ticket, as the keys, joined for a sentence.
 * @param memory what the sweep remembers
 * @param key the ticket's key
 */
const blockerKeys = (memory: Memory, key: string): string => (memory.listed.get(key)?.blockers ?? []).map((blocker) => blocker.key).join(", ");

/**
 * The label the tracker block names the instance's tickets by (`tickets.providers.tracker.ticketLabel`), or null when it names none.
 * @param context the pool
 */
function ticketLabelOf(context: PoolContext): string | null {
  const label = context.settings.providers.blocks.tracker.settings.ticketLabel?.value;
  return typeof label === "string" && label.trim() !== "" ? label.trim() : null;
}

/**
 * Whether a signal is one of the dead blockers' own.
 * @param signal the signal, whose target names the ticket it is about
 * @param signal.target the ticket the signal is about
 */
const isDead = ({ target }: BoardSignal): boolean => target?.startsWith(DEAD_BLOCKER_TARGET) === true;

/**
 * Replace the source's signals with the two halves', unless they are the ones written already. A half that is null failed, and its signals stay as they are.
 * @param context the pool
 * @param halves what each half gave
 */
function write(context: PoolContext, halves: SyncHalves): void {
  const { stateDir } = context.settings;
  const last = loadSignals(stateDir).filter((signal) => signal.kind === "unblocked-idle" || isDead(signal));
  const next = [...(halves.unblocked ?? last.filter((signal) => !isDead(signal))), ...(halves.dead ?? last.filter(isDead))];
  if (JSON.stringify(next) !== JSON.stringify(last)) setSignals(stateDir, "unblocked", next);
}

/**
 * Say `line` once for as long as the board runs: a failure that lasts is not repeated at each refresh.
 * @param memory what the sweep remembers
 * @param line what to say
 */
function sayOnce(memory: Memory, line: string): void {
  if (memory.said.has(line)) return;
  memory.said.add(line);
  log(line);
}

/**
 * Keep `changes` in what the sweep remembers.
 * @param memory what the sweep remembers
 * @param changes the fields that change, with their new values
 */
function remember(memory: Memory, changes: Partial<Memory>): void {
  Object.assign(memory, changes);
}

const memories = new WeakMap<PoolContext, Memory>();

/**
 * What the sweep of `context` remembers: made when it is first asked for, with what the state directory says was seen. A file that cannot be read THROWS.
 * @param context the pool
 */
function memoryOf(context: PoolContext): Memory {
  const kept = memories.get(context);
  if (kept !== undefined) return kept;
  const made: Memory = { seen: load(context.settings.stateDir), readAt: null, listed: new Map(), heldBy: new Map(), refused: new Map(), said: new Set() };
  memories.set(context, made);
  return made;
}

