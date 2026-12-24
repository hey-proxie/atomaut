/**
 * What a session's context window holds, and whether to keep it (HEY-91): the transcript read, the thresholds, and the verdict that a seat is cleared, compacted or left alone.
 *
 * Moved, unchanged, from `wake/fyi-delivery-and-limits.ts`.
 *
 * @module
 */

import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { familyMember } from "../../pulls/arm-pr.ts";
import { statMtime } from "../../claims/claim-stall.ts";
import { persistentRoles } from "../../project/project-roles.ts";
import { reviewerInstance } from "../../review/review-attribution.ts";
import { claudeTurns, sessionOf, transcriptFiles } from "../../accounts/token-audit.ts";
import { sessionsFile } from "./handoff-queue.ts";
import type { OrderClock } from "./order-clock.ts";
import { compactThresholdFor } from "./compact-threshold.ts";

export { COMPACT_THRESHOLD_TOKENS, compactThresholdFor, SONNET_WINDOW_TOKENS } from "./compact-threshold.ts";


/** What was done to a seat's window before an order -- the one word every caller's wording is read from (#3440). */
export const CONTEXT_ACTION = Object.freeze({ KEPT: "kept", COMPACTED: "compacted", CLEARED: "cleared" });

export const CONTEXT_WINDOW_TOKENS = 200_000;

export const KEEP_FILL_FRACTION = 0.5;

export const KEEP_FILL_TOKENS = CONTEXT_WINDOW_TOKENS * KEEP_FILL_FRACTION;

/**
 * WHAT A STANDING LEAD'S WINDOW IS WORTH KEEPING FOR (#3440, chairman's order of 2026-10-04, lever 1 on #928): a clear re-writes
 * the whole starting context at the cache-write price, and the orders to the busiest leads arrive close together, so most clears
 * threw away a window that was minutes old. BOTH NUMBERS ARE UNMEASURED STARTING CONSTANTS (`ceo`'s ruling) and live here, in one
 * place, so the measurement that moves them edits one line.
 *
 * `KEEP_WITHIN_MS` -- N, 30 minutes: the previous order's age at or under which the window is kept. WOULD CHANGE ON: the gap
 * distribution per lead at the point where the cache-write saving of a kept order stops exceeding the cost of the stale context
 * it carries, read from the transcripts (`token-audit.ts` sums `cache_creation_input_tokens` per session). Measured 2026-10-04 over
 * 2026-10-01..04: 32 of 50 gaps to `ceo` and 18 of 39 to `product-manager` were at or under 30 minutes, 3 of 11 to `orchestrator`.
 *
 * `KEEP_FILL_TOKENS` -- 50% of a 200k window: the cache read at or under which a recent window is kept and over which it is
 * `/compact`ed. WOULD CHANGE ON: where answers start to degrade, which nothing here measures and nobody has.
 */
export const KEEP_WITHIN_MS = 30 * 60 * 1000;

/**
 * THE LARGEST STATE FILE A CLEAR WILL REHYDRATE FROM (#4072): 8 KiB, about 2,000 tokens, so a cleared seat restarts on a small floor rather
 * than on a second window. AN UNMEASURED STARTING CONSTANT. WOULD CHANGE ON: the size of the state files managers actually write, read
 * from `state/`, and the first one that is refused at this size for being useful rather than bloated.
 */
export const STATE_FILE_MAX_BYTES = 8 * 1024;

/** How much of a transcript's start is read to learn whose it is: the wake prompt is its first message. A file whose head says nothing is read whole. */
export const TRANSCRIPT_HEAD_BYTES = 64 * 1024;

export const TRANSCRIPT_READER: { readText: (file: string) => string; readHead: (file: string) => string; } = {
  readText: (file) => readFileSync(file, "utf8"),
  readHead(file) {
    const fd = openSync(file, "r");
    try {
      const buffer = Buffer.alloc(TRANSCRIPT_HEAD_BYTES);
      return buffer.toString("utf8", 0, readSync(fd, buffer, 0, TRANSCRIPT_HEAD_BYTES, 0));
    } finally {
      closeSync(fd);
    }
  },
};

/** `claudeTurns`'s own name for a transcript that names no session; passed explicitly so the skip above and the parse cannot disagree about it. */
export const UNATTRIBUTED = "unattributed";

/**
 * An instance's or a persistent seat's action, by its `label` and the transcripts under `contextRoot`: compacted over {@link compactThresholdFor} its model, otherwise kept -- never cleared.
 */
export function overThreshold(label: string, contextRoot?: string) {
  const turn = instanceLastTurn(label, contextRoot);
  return turn !== null && turn.cacheRead > compactThresholdFor(turn.model) ? CONTEXT_ACTION.COMPACTED : CONTEXT_ACTION.KEPT;
}


/**
 * THE RECENT-ORDER DECISION FOR A STANDING SEAT THAT IS NOT PERSISTENT (#3440): `kept` when its previous order was at or under
 * {@link KEEP_WITHIN_MS} ago and its window at or under {@link KEEP_FILL_TOKENS}, `cleared` when recent and over AND a state file within its cap
 * exists to rehydrate from ({@link stateFileVerdict}, #4072) and `compacted` when it does not, `cleared` otherwise.
 * EVERY UNREADABLE FACT IS A CLEAR: no previous order on record, a transcript that cannot be read, a record dated in the future.
 * `stateRefusal` is why a recent, over-full window was compacted rather than cleared, when that is worth saying.
 *
 * @param label the seat whose window is asked about
 * @param clock the clock the orders are timed by: the last order's time, the time now and the seat's state file
 * @param contextRoot the folder the transcripts are read from; the real one by default
 */
export function recentOrderAction(label: string, clock: OrderClock, contextRoot?: string): { action: string; stateRefusal: string | null; } {
  const last = clock.lastOrderAt(label);
  const age = last === null ? null : clock.now() - last;
  if (age === null || age < 0 || age > KEEP_WITHIN_MS) return { action: CONTEXT_ACTION.CLEARED, stateRefusal: null };
  const tokens = instanceCacheRead(label, contextRoot);
  if (tokens === null) return { action: CONTEXT_ACTION.CLEARED, stateRefusal: null };
  if (tokens <= KEEP_FILL_TOKENS) return { action: CONTEXT_ACTION.KEPT, stateRefusal: null };
  const state = stateFileVerdict(label, clock);
  return state.usable ? { action: CONTEXT_ACTION.CLEARED, stateRefusal: null }
    : { action: CONTEXT_ACTION.COMPACTED, stateRefusal: state.refusal };
}

/**
 * A PER-ROW INSTANCE'S OWN CONTEXT SIZE, RIGHT NOW (#2688) -- the live proxy #928's own offline report is
 * built from, read live instead of only reported. `claudeTurns` and `transcriptFiles` are
 * `token-audit.ts`'s own readers; nothing here is a new metric, only this one read at delivery time.
 *
 * THE MOST RECENTLY WRITTEN TRANSCRIPT NAMING THIS SESSION WINS. More than one file can carry the session's
 * name (a restarted process opens a fresh one), and only the newest describes the window the next order
 * actually lands on.
 *
 * `null` IS "CANNOT TELL", NEVER ZERO: an instance whose transcript this cannot find or read is not
 * assumed small, so it is never sent a `/compact` on that account.
 *
 *  @param label the session whose context this is
 *  @param [root] the instance's own transcripts; real `~/.claude/projects`
 *   by default, injectable for a test
 * @param [reader] the file reads, a seam so a test can count them
 * @param reader.readText the whole-file reads
 * @param reader.readHead the head reads, for learning whose a file is
 */
export function instanceCacheRead(label: string, root: string = join(process.env.HOME ?? "", ".claude", "projects"), reader: { readText: (file: string) => string; readHead: (file: string) => string; } = TRANSCRIPT_READER): number | null {
  return newestTranscriptRead(label, root, { reader, pick: (text) => claudeTurns(text, UNATTRIBUTED).filter((t) => t.session === label).at(-1)?.cacheRead ?? null });
}

/** The last turn of the session `label` in the newest transcript under `root` that is its own, read by `reader`: its cache read and its model; null when there is none. */
export function instanceLastTurn(label: string, root: string = join(process.env.HOME ?? "", ".claude", "projects"), reader: { readText: (file: string) => string; readHead: (file: string) => string; } = TRANSCRIPT_READER): { cacheRead: number; model: string } | null {
  return newestTranscriptRead(label, root, {
    reader,
    pick: (text) => {
      const turn = claudeTurns(text, UNATTRIBUTED).filter((t) => t.session === label).at(-1);
      return turn === undefined ? null : { cacheRead: turn.cacheRead, model: turn.model };
    },
  });
}

/**
 * Does this seat KEEP its context across orders -- a per-row instance (#2483) or a persistent seat (#3415)? The one
 * question a caller that REPORTS the delivery asks, so its wording cannot disagree with {@link clearBeforeOrder}.
 *  @param label the seat whose context is asked about
 *  @param [sessions] the roster, injectable for a test
 */
export function keepsContext(label: string, sessions: string | URL = sessionsFile()) {
  return isPerRowInstance(label) || isPersistentRole(label, sessions);
}

/**
 * IS THIS A SESSION WHOSE ONLY WORK IS ONE ROW (#2483) -- and so one that must never be cleared between orders.
 *
 * ONE PREDICATE, CALLING THE TWO READERS THAT ALREADY SAY SO, and no pattern of its own: {@link familyNumber} for
 * the roster's spare family (`worker-4` onward) and `reviewerInstance` for `reviewer-<n>` and `reviewer-<key>-<n>`, which lives in
 * another module and also refuses the retired `reviewer-2`. `worker-capture`, `worker-tooling` and `worker-judge`
 * share the `worker-` prefix and answer `null` on both, so they stay standing seats and keep the clear.
 *
 * @param label the session asked about
 */
export function isPerRowInstance(label: string) {
  return familyMember(label) !== null || reviewerInstance(label) !== null;
}

/**
 * Is this address a PERSISTENT seat -- one whose context is kept and compacted, never wiped before an order (#3415)?
 * Answered from the FILE and not a process list, so it holds for a seat that has no process yet.
 *
 *
 * @param label the address asked about
 * @param [path] the roster file; a parameter so a test can hand it a fixture
 */
export function isPersistentRole(label: string, path: string | URL = sessionsFile()): boolean {
  return persistentRoles(path).includes(label);
}

/**
 * THE LOOP BOTH READS SHARE: NEWEST FIRST, STOPPING AT THE FIRST FILE THAT NAMES THE SESSION, is "the most recently written transcript naming it wins" without reading
 * the rest (a11ign/a11ign#3566, slice 6): this read every transcript on the host, 3.3 GB, parsed whole, once per order delivered -- 22 s of
 * CPU measured for ONE call, and the largest part of a waking tick's `wake` phase. A tie in mtime keeps the first in directory order, as `>` did.
 * A file that names the session and for which `pick` has no answer falls through to the next, exactly as the cache read always did.
 * `claudeTurns` stamps every turn with one session, so a file that is another's has none to find, and its parse is skipped.
 *
 * @param label the session whose transcript is wanted
 * @param root the folder the transcripts are under
 * @param search the file reads, and what is picked from a transcript's text
 * @param search.reader the file reads: the whole text and the head
 * @param search.reader.readText reads a whole file
 * @param search.reader.readHead reads the start of a file
 * @param search.pick answers what this read wants from a transcript's text, or null when it has none
 */
export function newestTranscriptRead<T>(label: string, root: string, search: { reader: { readText: (file: string) => string; readHead: (file: string) => string; }; pick: (text: string) => T | null }): T | null {
  const { reader, pick } = search;
  for (const { file } of newestFirst(transcriptFiles(root))) {
    const found = pickFromTranscript({ file, label, reader, pick });
    if (found !== null) return found;
  }
  return null;
}

function pickFromTranscript<T>({ file, label, reader, pick }: Readonly<{ file: string; label: string; reader: { readText: (file: string) => string; readHead: (file: string) => string; }; pick: (text: string) => T | null }>): T | null {
  if (namesAnotherSession(file, label, reader)) return null;
  const read = readWholeTranscript(file, reader);
  if (read === null || (sessionOf(read.text) ?? UNATTRIBUTED) !== label) return null;
  return pick(read.text);
}

function readWholeTranscript(file: string, reader: { readText: (file: string) => string; }): { text: string; } | null {
  try {
    return { text: reader.readText(file) };
  } catch {
    return null;
  }
}

/**
 * Whether the head of this transcript already says it is ANOTHER session's. `claudeTurns` takes a file's session from the FIRST `You are \`x\``
 * anywhere in it, so a match in the head is that very match, and a file whose first match is not `label` has no turn for `label`: skipping it
 * changes no answer. A head with no match says nothing, and a head that cannot be read says nothing -- both fall through to the whole-file read.
 *
 * @param file the transcript whose head is read
 * @param label the session the file must be its own of
 * @param reader reads the head of a file
 * @param reader.readHead reads the start of a file
 */
export function namesAnotherSession(file: string, label: string, reader: { readHead: (file: string) => string; }) {
  const read = readHeadOf(file, reader);
  if (read === null) return false;
  const named = sessionOf(read.head);
  return named !== null && named !== label;
}

function readHeadOf(file: string, reader: { readHead: (file: string) => string; }): { head: string; } | null {
  try {
    return { head: reader.readHead(file) };
  } catch {
    return null;
  }
}

/**
 * @param files the transcript files to order
 * @returns newest first; equal mtimes keep their given order (the sort is stable)
 */
export function newestFirst(files: string[]): { file: string; mtime: number; }[] {
  return files.map((file) => ({ file, mtime: statMtime(file) ?? 0 })).sort((a, b) => b.mtime - a.mtime);
}

/**
 * CAN THIS SEAT BE CLEARED INSTEAD OF COMPACTED (#4072): only if the state it would be rehydrated from exists and is within
 * {@link STATE_FILE_MAX_BYTES}. ABSENT, EMPTY, UNREADABLE AND OVERSIZED ARE FOUR DIFFERENT ANSWERS and none is a pass, because a clear
 * that nothing rehydrates throws away what a compaction would have summarised. An oversized file is REFUSED WITH ITS SIZE and never
 * truncated: half of a state file is a state nobody wrote.
 *
 * @param label the seat whose state file is asked about
 * @param clock the clock that names the seat's state file
 *
 * @returns `refusal` is null for an absent file, which is the ordinary
 *   state before any seat writes one and is not worth a line
 */
export function stateFileVerdict(label: string, clock: OrderClock): { usable: true; } | { usable: false; refusal: string | null; } {
  const file = clock.stateFile?.(label) ?? null;
  if (file === null) return { usable: false, refusal: null };
  const read = regularFileSize(file);
  if ("refusal" in read) return { usable: false, refusal: read.refusal };
  const { bytes } = read;
  if (bytes === 0) return { usable: false, refusal: `state file ${file} is empty, so the window is compacted` };
  if (bytes > STATE_FILE_MAX_BYTES) {
    return { usable: false, refusal: `state file ${file} is ${bytes} bytes, over the ${STATE_FILE_MAX_BYTES}-byte cap (not truncated), so the window is compacted` };
  }
  return { usable: true };
}

/**
 * THE SIZE OF A STATE FILE THAT IS A REGULAR FILE AND CAN BE OPENED, or why it is not one (#4072). `stat` alone answers for a directory, a
 * socket or an unreadable file, and a clear that nothing can rehydrate from is the loss this check exists to prevent. ABSENT is a
 * `null` refusal: the ordinary state before a seat writes one.
 *
 * @param file the state file to measure
 */
export function regularFileSize(file: string): { bytes: number; } | { refusal: string | null; } {
  try {
    return openableFileSize(file);
  } catch (err: any) {
    return err?.code === "ENOENT" ? { refusal: null }
      : { refusal: `state file ${file} could not be read (${String(err?.code ?? err).slice(0, 60)}), so the window is compacted` };
  }
}

function openableFileSize(file: string): { bytes: number; } | { refusal: string; } {
  const stat = statSync(file);
  if (!stat.isFile()) return { refusal: `state file ${file} is not a regular file, so the window is compacted` };
  closeSync(openSync(file, "r"));
  return { bytes: stat.size };
}
