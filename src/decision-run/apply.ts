// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is reached only through the port it is given; the one file this module touches is a per-item lease under a state directory it is handed. Nothing here spawns a process.
/**
 * This module does not decide what an answer means: the caller supplies `actions`, and nothing here names a cause.
 */
import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ItemEvent, ItemRef, StateChange, TicketPort } from "../ticket-port/port.ts";

/** How long a lease holds an item before another run may take it, in milliseconds. */
export const LEASE_MS = 10 * 60 * 1000;

/** The directory under the state directory that holds one lease file per item. */
export const LEASE_DIR = "decision-leases";

export type LeaseResult = Readonly<{ held: false; leaseId: string }> | Readonly<{ held: true; by: string }>;

type LeaseRecord = { runId: string; at: number };

/**
 * Takes the item's lease for `runId`. `{ held: true, by }` when another run's lease is live. The same run asking again renews its own lease.
 * An unreadable lease file is treated as stale (a half-written file must not hold an item for ever), and a lease dated in the future is live
 * until `LEASE_MS` after that date, never longer, so a skewed clock cannot park an item indefinitely.
 * Replacing a lease is read-then-write, so it is done under an exclusive `.lock` file, and the lease is read again inside it. A lock left by a crash
 * is broken once it is older than LEASE_MS, the only window in which the exclusion is not exact.
 * @param stateDir the state directory that holds the lease files
 * @param ref the item whose lease is taken
 * @param request who asks for the lease, and when
 * @param request.runId the run asking for the lease
 * @param request.nowMs the current time, in milliseconds
 */
export function leaseItem(stateDir: string, ref: ItemRef, request: { runId: string; nowMs: number }): LeaseResult {
  const { runId, nowMs } = request;
  const path = leasePath(stateDir, ref);
  mkdirSync(join(stateDir, LEASE_DIR), { recursive: true });
  const body = JSON.stringify({ runId, at: nowMs } satisfies LeaseRecord);
  if (createLeaseIfAbsent(path, body)) return { held: false, leaseId: runId };
  const lock = `${path}.lock`;
  if (!takeLock(lock, nowMs)) return { held: true, by: readLease(path)?.runId ?? "takeover-in-progress" };
  return underHeldLock(lock, () => replaceLease(path, { body, runId, nowMs }));
}

function createLeaseIfAbsent(path: string, body: string): boolean {
  try {
    writeFileSync(path, body, { flag: "wx" });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

function underHeldLock<T>(lock: string, work: () => T): T {
  try {
    return work();
  } finally {
    removeLock(lock);
  }
}

function removeLock(lock: string): void {
  try {
    unlinkSync(lock);
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // already gone
  }
}

function replaceLease(path: string, { body, runId, nowMs }: { body: string; runId: string; nowMs: number }): LeaseResult {
  const current = readLease(path);
  if (current && current.runId !== runId && Math.abs(nowMs - current.at) < LEASE_MS) return { held: true, by: current.runId };
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, body);
  renameSync(tmp, path);
  return { held: false, leaseId: runId };
}

function readLease(path: string): LeaseRecord | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<LeaseRecord>;
    return typeof parsed.runId === "string" && typeof parsed.at === "number" && Number.isFinite(parsed.at) ? { runId: parsed.runId, at: parsed.at } : null;
  } catch {
    return null;
  }
}

/**
 * One file name per item: the tracker, scope and number, with anything but a letter, digit, dot or dash replaced so a scope's `/` cannot leave the directory.
 * @param stateDir the state directory the lease directory is under
 * @param ref the item the lease is for
 */
export function leasePath(stateDir: string, ref: ItemRef): string {
  const safe = (s: string): string => s.replace(/[^A-Za-z0-9.-]/g, "_");
  return join(stateDir, LEASE_DIR, `${safe(ref.tracker)}~${safe(ref.scope)}~${ref.id}.json`);
}

/**
 * Creates `lock` exclusively; a lock older than LEASE_MS is a crashed taker's and is removed once before trying again.
 * @param lock the path of the lock file
 * @param nowMs the current time, in milliseconds
 */
function takeLock(lock: string, nowMs: number): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (writeLockOnce(lock, nowMs) !== null) return true;
    if (staleLockOutcome(lock, nowMs) === "give-up") return false;
  }
  return false;
}

function writeLockOnce(lock: string, nowMs: number): boolean | null {
  try {
    writeFileSync(lock, String(nowMs), { flag: "wx" });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return null;
  }
}

/**
 * Breaks a lock left by a crashed taker, or reports that a live one holds it. A lock that cannot be read was released by its holder between the two calls.
 * @param lock the path of the lock file
 * @param nowMs the current time, in milliseconds
 */
function staleLockOutcome(lock: string, nowMs: number): "give-up" | "retry" {
  try {
    if (nowMs - statSync(lock).mtimeMs >= LEASE_MS) { unlinkSync(lock); return "retry"; }
    return "give-up";
  } catch {
    return "retry";
  }
}

/**
 * Removes the lease only when `runId` holds it. Returns whether a lease was removed. The ownership read and the unlink happen under the same
 * `.lock` a takeover uses, so a run that took the lease between the two cannot have its lease removed. When the lock is held by another taker
 * nothing is removed (false): the lease then ends by its own age, which is the safe direction.
 * @param stateDir the state directory the lease directory is under
 * @param ref the item the lease is for
 * @param runId the run that asks to release its lease
 */
export function releaseItem(stateDir: string, ref: ItemRef, runId: string): boolean {
  const path = leasePath(stateDir, ref);
  const lock = `${path}.lock`;
  if (readLease(path)?.runId !== runId) return false;
  if (!takeLock(lock, Date.now())) return false;
  return releaseHeldLease(path, lock, runId);
}

function releaseHeldLease(path: string, lock: string, runId: string): boolean {
  try {
    return underHeldLock(lock, () => unlinkOwnLease(path, runId));
  } catch {
    return false;
  }
}

function unlinkOwnLease(path: string, runId: string): boolean {
  if (readLease(path)?.runId !== runId) return false;
  unlinkSync(path);
  return true;
}

export type ApplyInput = Readonly<{
  ref: ItemRef;
  /** The instant the brief was read, ISO: an item with an event after it has changed since. */
  sinceAt: string;
  /** The answers the question allowed. */
  allowed: readonly string[];
  decision: Readonly<{ answer: string; text: string; kind: string }>;
  role: string;
  runId: string;
  /** What the caller's class says this answer means; this module applies it and does not choose it. */
  actions: StateChange;
}>;

export type ApplyResult =
  | Readonly<{ outcome: "applied"; commentId: string; changed: boolean; actions: StateChange }>
  | Readonly<{ outcome: "unreadable" }>
  | Readonly<{ outcome: "stale"; newestAt: string }>
  | Readonly<{ outcome: "refused"; answer: string; allowed: readonly string[] }>;

/**
 * Applies a decision, writing nothing unless the item is readable, unchanged since `sinceAt` and the answer is allowed.
 * An event whose time cannot be read counts as newer than the brief, because an unknown time is "could not determine" and must not be written through.
 * @param port the tracker the item is read from and written to
 * @param input the decision, the brief's time and the state change the answer means
 */
export function applyDecision(port: TicketPort, input: ApplyInput): ApplyResult {
  const item = port.readItem(input.ref);
  if (item === null) return { outcome: "unreadable" };

  const newerAt = firstNewerEventAt(item.events, input.sinceAt);
  if (newerAt !== null) return { outcome: "stale", newestAt: newerAt };

  if (!input.allowed.includes(input.decision.answer)) return { outcome: "refused", answer: input.decision.answer, allowed: input.allowed };

  const commentId = port.postDecision(input.ref, { role: input.role, runId: input.runId, kind: input.decision.kind, text: input.decision.text });
  const changed = changeStateIfDeclared(port, input.ref, input.actions);
  return { outcome: "applied", commentId, changed, actions: input.actions };
}

function firstNewerEventAt(events: readonly ItemEvent[], sinceAt: string): string | null {
  const since = Date.parse(sinceAt);
  for (const event of events) {
    const at = Date.parse(event.at);
    if (Number.isNaN(since) || Number.isNaN(at) || at > since) return event.at;
  }
  return null;
}

function changeStateIfDeclared(port: TicketPort, ref: ItemRef, actions: StateChange): boolean {
  const { state, addFlags, removeFlags } = actions;
  const empty = state === undefined && !(addFlags?.length) && !(removeFlags?.length);
  return empty ? false : port.changeState(ref, actions);
}
