// @ts-check
/** It is sent to the browser as one script with its relative imports dropped, so it imports only what that script can run without. */
import { overlapWait } from "../file-holds/overlap-hold.ts";
import { reservedBy } from "../file-holds/overlap-reserve.ts";
import { waitsOn, workStatus } from "../pull-status-and-notes/status-and-holds.ts";
import { dayOf } from "../run-reason/worker-words.ts";
import { clockOf } from "../run-view/update-banner.ts";
import { openPulls, RUN_STATUSES, type ViewEntry } from "../view-types-and-filters.ts";
import type { RunStatus } from "../view-types-and-filters.types.ts";
import { isAwaitingDeclaration } from "./declaration-wait.ts";
import { idleBlockerOf, idleWords } from "./idle-blocker.ts";
import type { DeclaredWait, HolderMove, LongWait, RunMove, WaitTarget } from "./long-waits.types.ts";
import { untilOf } from "./wait-deadline.ts";

/** How long a queued run may wait on the same ticket before the board and `doctor` list the wait: two hours. */
export const LONG_WAIT_MS = 2 * 60 * 60_000;

/** The statuses of a run that moves on its own, or when a pull request is reviewed or merged: something is at work on it, or it is only waiting for GitHub. Waiting is read by why it waits ({@link waitingMove}). Any other status needs a person or another ticket first. */
const MOVES: ReadonlySet<RunStatus> = new Set(["working", "planning", "reviewing", "queued", "awaiting-review", "ready-to-merge", "publishing"]);

/**
 * The label the board shows for a status, which is the status itself when the board has no label for it.
 * @param status the status whose label is shown
 */
const labelOf = (status: RunStatus): string => RUN_STATUSES.find((each) => each.status === status)?.label ?? status;

/**
 * Whether a run has waited on `target` for longer than {@link LONG_WAIT_MS} at `now`: the board recorded the start of a wait on that ticket (`waitSince`), not on another one. PURE.
 * @param since when the run's current wait started, and on which ticket, if recorded
 * @param target the ticket the run waits on now
 * @param now the time, in milliseconds
 */
const hasWaitedLong = (since: ViewEntry["waitSince"], target: WaitTarget, now: number): since is NonNullable<ViewEntry["waitSince"]> =>
  since !== undefined && since.on === target.key && now - since.since > LONG_WAIT_MS;

/**
 * The queued runs that have waited more than {@link LONG_WAIT_MS} at `now` on the ticket they wait on now, longest first. A wait the board has not recorded the start of is not counted. PURE.
 * @param entries the board's entries
 * @param now the time, in milliseconds
 */
export function longWaits(entries: readonly ViewEntry[], now: number): LongWait[] {
  return entries.flatMap((entry): LongWait[] => {
    const target = waitTarget(entry, entries);
    const since = entry.waitSince;
    if (target === null || !hasWaitedLong(since, target, now)) return [];
    return [{ key: entry.ticket.key, on: target.key, kind: target.kind, since: since.since, holder: holderMove(target.key, entries) }];
  }).toSorted((a, b) => a.since - b.since || (a.key < b.key ? -1 : 1));
}

/**
 * What a queued run waits on right now: its first blocker that holds it, else the run whose files it contests or whose reservation holds it (A11-556); null for a run that is not queued or waits on neither. PURE.
 * @param entry the run's entry
 * @param entries the board's entries
 */
export function waitTarget(entry: ViewEntry, entries: readonly ViewEntry[]): WaitTarget | null {
  if (entry.phase !== "queued") return null;
  const blocker = waitsOn(entry, entries)[0];
  if (blocker !== undefined) return { key: blocker.key, kind: "blocker" };
  const holder = overlapWait(entry, entries) ?? reservedBy(entry, entries);
  return holder === null ? null : { key: holder.key, kind: "files" };
}

/**
 * Where the ticket `on` stands on the board and whether it can move: a ticket with no run is worked by nobody, so the sentence says what the board does about it (A11-347); a Blocked one waits on another ticket itself, and a Waiting one is read by what it waits on. PURE.
 * @param on the key of the ticket
 * @param entries the board's entries
 */
export function holderMove(on: string, entries: readonly ViewEntry[]): HolderMove {
  const runs = entries.filter(({ ticket }) => ticket.key === on);
  const run = runs.find(({ phase }) => phase !== "finished") ?? runs[0];
  if (run === undefined) {
    const idle = idleBlockerOf(on, entries);
    return { moves: idle !== null, words: idleWords(on, idle) };
  }
  const status = workStatus(run, entries);
  const move = runMove(run, status, entries);
  return { moves: move.moves, words: `${on} is ${labelOf(status)}${move.on}, so it ${move.moves ? "can" : "cannot"} move by itself` };
}

/**
 * Whether a run with the status the board shows can move by itself, and what the sentence names after the status: what it waits on, or the files or ticket a queued one waits behind. PURE.
 * @param run the run's entry
 * @param status the status the board shows for it
 * @param entries the board's entries
 */
function runMove(run: ViewEntry, status: RunStatus, entries: readonly ViewEntry[]): RunMove {
  if (status === "waiting") return waitingMove(run, entries);
  const itself = waitTarget(run, entries);
  return { moves: MOVES.has(status), on: itself === null ? "" : `, waiting on ${itself.key}${itself.kind === "files" ? "'s files" : ""}` };
}

/**
 * Why a Waiting run waits, read as {@link workStatus} reads it (A11-510): a running run out of Claude allowance resumes at the reset (A11-434), and one parked on background work, a fleet job or a CI run its worker declared is
 * woken by the pool, at the deadline at the latest (A11-272), so both move by themselves, past their deadline too, which is the stall detection's case. A declared wait on the person's session waits on a person, and one on
 * another ticket or a pull request, like a finished run the planner marked as waiting on a ticket (`waitingOnTicket`, A11-343), moves only when that ticket does, as a Blocked run does. PURE.
 * @param run the run's entry
 * @param entries the board's entries
 */
function waitingMove(run: ViewEntry, entries: readonly ViewEntry[]): RunMove {
  if (isAwaitingDeclaration(run)) return { moves: true, on: " for the board to read what its merged pull requests declared" };
  if (run.phase !== "finished" && run.loginHeld !== undefined) return { moves: false, on: " for the Claude login on this host" };
  const held = run.allowance;
  if (held !== undefined && run.phase !== "finished") return { moves: true, on: ` for its Claude allowance, until ${dayOf(held.until, held.since)}${clockOf(held.until)}` };
  const note = run.working;
  if (run.phase !== "finished" && note?.waiting === true) {
    const others = waitedOnOthers(note.waits ?? [], entries);
    return others === null ? { moves: true, on: ` on background work${untilOf(note)}` } : { moves: false, on: ` on ${others}` };
  }
  return { moves: false, on: run.waitingOnTicket === undefined ? "" : ` on ${run.waitingOnTicket.key}` };
}

/**
 * What a declared wait the run's worker sits in waits on that only a person or another ticket ends: the person's session, a ticket, or a pull request (named by the ticket whose run has it open, else by its address); null when nothing does. PURE.
 * @param waits the waits the run's worker declared
 * @param entries the board's entries
 */
function waitedOnOthers(waits: readonly DeclaredWait[], entries: readonly ViewEntry[]): string | null {
  if (waits.some(({ kind }) => kind === "session")) return "the person's session";
  for (const wait of waits) {
    if (wait.kind === "ticket") return wait.key;
    if (wait.kind === "pullRequest") return entries.find((entry) => openPulls(entry).some(({ url }) => url === wait.url))?.ticket.key ?? wait.url;
  }
  return null;
}

/**
 * The sentence the board and `doctor` say of a long wait: `A11-229 has waited 31 h 20 min on A11-232's files: A11-232 is Blocked, waiting on A11-231, so it cannot move by itself.` PURE.
 * @param wait the long wait
 * @param now the time, in milliseconds
 */
export const longWaitSentence = (wait: LongWait, now: number): string =>
  `${wait.key} has waited ${waitedWords(now - wait.since)} on ${wait.on}${wait.kind === "files" ? "'s files" : ", which blocks it"}: ${wait.holder.words}.`;

/**
 * How long a wait has run, as the board says a duration: `45 min`, `31 h 20 min`. PURE.
 * @param ms the length of the wait, in milliseconds
 */
export function waitedWords(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
