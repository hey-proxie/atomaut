/**
 * Split out of `src/ticket-mode/queue/queue-transitions.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: CheckHeads, approve, backgroundMark, conflictToCarry, endedRestOf, heldOverlap, holdForSession, keepCheckHeads, noteWorking, observe, planDone, recordPaths, recordVerdictNotPosted, respond, startAnyway, watchWorking. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { openPulls, type CheckHead } from "../board-view/view-types-and-filters.ts";
import { listedOpenPulls } from "../board-view/listed-pulls.ts";
import { overlapWait } from "../board-view/overlap-hold.ts";
import { reservedBy } from "../board-view/overlap-reserve.ts";
import { isParked, runActions } from "../board-view/pull-status-and-notes.ts";
import { conflictLine, conflictsIn } from "../worker-files.ts";
import { conflictingPulls } from "../board-view/pull-conflict.ts";
import { loggedPersonRound } from "./queue-person-round.ts";
import { respondRefusal } from "./queue-respond-refusal.ts";
import { logEvent, shortReason } from "./run-log.ts";
import { declaredMark, repeatOf, undeclaredMark } from "../wait-on/wait-note.ts";
import type { Judged } from "../wait-on/wait-verdict.ts";
import type { Wait } from "../wait-on/wait-types.ts";
import {
  BACKGROUND_GONE, BACKGROUND_GONE_MS, find, replace, reviewRound, reviewable, type Background,
  type Entry, type Outcome, type PullRequest, type Queue, type WorkingNote,
} from "./queue-entries-and-outcomes.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

/**
 * A person asked the worker to answer the current feedback on a finished run's open pull requests, whatever its outcome ended on: Ready to merge, Published,
 * handed back after the board's own rounds, needs-human, crashed, or ready for review. The ticket goes back on the queue, at the end, as a review round that
 * resumes the same worker, and the count of the board's own rounds begins again, so watching carries on after it. A run handed back for a conflict carries the
 * conflict lines, and so does one whose open pull request the watch read as conflicting (A11-293), so its round merges the base in first (A11-125). A run whose pull requests are drafts is approved, which marks them ready and starts the
 * same round. Throws, naming why, for a run Respond cannot act on ({@link respondRefusal}), so the board says it. A parked run is the pool's: it closes the
 * run's workspace, then asks this. `foundOnHost` is the open pull requests the code host holds for the ticket that the run's record does not (A11-240): a run whose record holds no
 * open pull request answers those instead of being refused, so a crash that emptied the record does not leave a pull request nobody can respond on.
 */
export function respond(queue: Queue, key: string, now: number, foundOnHost: readonly PullRequest[] = []): Queue {
  const entry = find(queue, key);
  // A run that ended on drafts is approved, which marks its recorded drafts ready: a pull request found only on the code host is not its to approve.
  const found = entry?.outcome?.kind === "draft-pr" ? [] : foundOnHost;
  const refusal = respondRefusal(key, entry, found);
  if (refusal !== null) throw new Error(refusal);
  if (entry === undefined || isParked(entry)) throw new Error(`${key}'s workspace is open: it is closed before Respond acts`);
  const recorded = openPulls(entry);
  if (entry.outcome?.kind === "draft-pr") return approve(queue, key, now);
  const conflict = conflictToCarry(entry);
  const queued = { ...queue, entries: [...queue.entries.filter((e) => e.ticket.key !== key), { ...reviewRound(withoutKeys(entry, "findingRounds"), recorded.length > 0 ? recorded : found, now), asked: true, ...(conflict === null ? {} : { conflict }) }] };
  return loggedPersonRound(queued, entry, "respond", now, conflict === null ? null : shortReason(conflict));
}

/**
 * A person reviewed a finished run's DRAFT pull requests and approved them: the ticket goes back on the queue, at the end, as a REVIEW RUN. It
 * resumes the worker that wrote the code (its `session`), marks the pull requests ready, waits for their checks and review, and fixes what they
 * find. Only its pull requests still open are reviewed. A run with none open, one parked or settled by its tracker, and one whose pull requests
 * are ready already ({@link respond} is theirs) are left alone.
 */
export function approve(queue: Queue, key: string, now: number): Queue {
  const entry = find(queue, key);
  if (entry === undefined || entry.outcome?.kind !== "draft-pr" || !reviewable(entry)) return queue;
  const queued = { ...queue, entries: [...queue.entries.filter((e) => e.ticket.key !== key), reviewRound(withoutKeys(entry, "findingRounds"), listedOpenPulls(entry), now)] };
  return loggedPersonRound(queued, entry, "approve", now, null);
}

/**
 * The conflict lines a Respond round carries, or null: those the run was handed back for (A11-125) and those of its open pull requests the last watch read as conflicting (A11-293), each once. A run handed to a person is not woken for a conflict,
 * so the pull request's own record is where Respond finds it. PURE.
 */
function conflictToCarry(entry: Entry): string | null {
  const named = conflictsIn(entry.handedBack ?? "")?.split("\n") ?? [];
  const read = conflictingPulls(entry).map(({ url, base }) => conflictLine(url, base));
  const lines = [...new Set([...named, ...read])];
  return lines.length === 0 ? null : lines.join("\n");
}

/**
 * A person started a queued run anyway, past the overlap it is Blocked on (A11-125): it starts beside the run that holds a path it shares, as a live
 * run would, and the overlap is recorded as overridden on the run. Refused, naming why, when the run is not queued or nothing overlaps it now, since it
 * starts on its own; and when it waits on a ticket or its plan, which this does not pass.
 */
export function startAnyway(queue: Queue, key: string, now: number): Queue {
  const entry = find(queue, key);
  if (entry === undefined || entry.phase !== "queued") throw new Error(`${key} is not queued, so there is no overlap to start past`);
  const held = heldOverlap(entry, queue.entries);
  if (held === null) throw new Error(`nothing overlaps ${key} now, so there is no overlap to start past`);
  if (!runActions(entry, undefined, queue.entries).includes("start-anyway")) throw new Error(`${key} waits on a ticket or its plan, which Start anyway does not pass`);
  return replace(queue, key, (e) => ({ ...e, overlapOverride: { ...held, at: now } }));
}

/**
 * What holds the queued run `entry` on files, as the override records it: the run it overlaps, else (A11-556) the run whose reservation holds it, with no pull request and the first file they share (null when they share a repository, not a
 * file). Null when neither holds it. `entries` is the queue. PURE.
 */
function heldOverlap(entry: Entry, entries: readonly Entry[]): Omit<NonNullable<Entry["overlapOverride"]>, "at"> | null {
  const wait = overlapWait(entry, entries);
  if (wait !== null) return { holder: wait.key, pull: wait.pull, path: wait.path };
  const reservation = reservedBy(entry, entries);
  return reservation === null ? null : { holder: reservation.key, pull: null, path: reservation.overlaps[0] ?? null };
}

/** What the board has answered the red checks of a run's pull requests at, by URL (A11-154). */
export type CheckHeads = Readonly<Record<string, CheckHead>>;

/**
 * Keep what a watch pass did about a run's red checks (`made`, by URL) on the run `key` of `queue`, a run that was handed a round while the pass read (HEY-194). Merged into the record the entry holds, so a record the round or another writer set meanwhile stays.
 * Written to a finished run and to a review round, which carries `checkHeads` (`carriedFields`); any other entry, such as a fresh retry that starts over, is left as it is. PURE.
 */
export function keepCheckHeads(queue: Queue, key: string, made: CheckHeads): Queue {
  return replace(queue, key, (entry) => (entry.phase === "finished" || entry.review !== undefined ? { ...entry, checkHeads: { ...entry.checkHeads, ...made } } : entry));
}

/**
 * A queued review round or talk session is held back by the agent of an earlier session in another workspace (`wait` says which), or is not (`wait` undefined);
 * `note`, when given, says what the board closed of that earlier session first (A11-154). A run that is not queued is left alone. PURE.
 */
export function holdForSession(queue: Queue, key: string, wait: string | undefined, note?: string): Queue {
  return replace(queue, key, (entry) => {
    if (entry.phase !== "queued") return entry;
    const rest = withoutKeys(entry, "sessionWait");
    return { ...rest, ...(wait === undefined ? {} : { sessionWait: wait }), ...(note === undefined ? {} : { sessionNote: note }) };
  });
}

/**
 * What herdr says the agent is doing: `working` marks it seen, and any status but the four ordinary ones means it is waiting on a person. `prompt` is the first line of
 * the dialog its pane shows, kept while it waits and dropped when it does not (A11-174).
 */
export function observe(queue: Queue, key: string, status: string, prompt?: string, now?: number): Queue {
  const waiting = !["working", "idle", "done", "unknown"].includes(status);
  const before = find(queue, key);
  const was = before?.waiting === true;
  const observed = replace(queue, key, ({ prompt: _earlier, ...entry }) =>
    ({ ...entry, seenWorking: entry.seenWorking === true || status === "working", waiting, ...(waiting && prompt !== undefined ? { prompt } : {}) }));
  // A change of whether the run waits is the event: the pool observes it on every pass (A11-219).
  if (before === undefined) return observed;
  if (waiting && !was) return logEvent(observed, key, now, { kind: "needs-you", reason: shortReason(prompt ?? "") ?? status });
  return !waiting && was ? logEvent(observed, key, now, { kind: "answered", by: "terminal" }) : observed;
}

/**
 * A running run's worker wrote a `working` outcome at `at`: record its reason, and the job or declared events and the time it gave in `wait` (A11-236, A11-245), as the run's latest note, with its agent idle since `now`, and keep
 * the run running. A note no newer than the one recorded changes nothing, so the stall clock is not reset by reading the same file again. A run
 * that is not running is left alone: a `working` outcome never ends, parks or revives one. A declared wait that only repeats the one the worker was just woken from is marked a repeat (see {@link repeatOf}).
 */
export function noteWorking(queue: Queue, key: string, reason: string, at: number, now: number, wait: Readonly<{ waitingOn?: string; waits?: readonly Wait[]; until?: number }> = {}): Queue {
  return replace(queue, key, (entry) => {
    const nothingNoted = entry.phase !== "running" || (entry.working !== undefined && at <= entry.working.at);
    if (nothingNoted) return entry;
    const { waitingOn, waits, until } = wait;
    return {
      ...entry,
      working: {
        reason, at, idleSince: now,
        ...(waitingOn === undefined ? {} : { waitingOn }), ...(waits === undefined ? {} : { waits }), ...(until === undefined ? {} : { until }),
        ...(entry.working?.resumed === true ? { resumed: true } : {}),
        ...(entry.working?.fed === undefined ? {} : { fed: entry.working.fed }),
        ...(entry.working?.stuckTold === undefined ? {} : { stuckTold: entry.working.stuckTold }),
        ...repeatOf(entry.working, waits),
      },
    };
  });
}

/**
 * What herdr says a running run with a working note is doing, at `now`. Working clears the idle clock and the stall: its background work woke it.
 * Idle or done starts the clock when it is not running already, and marks the run stalled once it has run for `stallMs`. Any other status, and a
 * run with no note, changes nothing. `background` is what the board reads of the run's background work, which an idle run with no work to wake it
 * reaches within {@link BACKGROUND_GONE_MS} (see {@link backgroundMark}); the default, null, is a run whose transcript and pane cannot be read.
 *
 * A11-236: a run that waits on background work (live, or a job named in its note) is not on that clock: see {@link undeclaredMark}. A run whose transcript
 * shows its background work `over` is the exception, even with a job named: once {@link BACKGROUND_GONE_MS} has passed it is stalled, not waiting (HEY-94),
 * because work that has ended wakes nobody. A job named with only a pane that counts none keeps waiting until its deadline, since the pane may be blind to an agent.
 * A11-245: a run whose note declared the events it waits on is judged from `judged`, the latest reading of them, and ignores its pane: see {@link declaredMark}.
 */
export function watchWorking(queue: Queue, key: string, status: string, now: number, stallMs: number, background: Background = null, judged: Judged | null = null): Queue {
  return replace(queue, key, (entry) => {
    const note = entry.working;
    if (entry.phase !== "running" || note === undefined) return entry;
    if (status === "working") {
      const awake = withoutKeys(note, "idleSince", "stalled", "stallReason", "noBackgroundSince", "waiting");
      return { ...entry, working: awake };
    }
    if (status !== "idle" && status !== "done") return entry;
    const idleSince = note.idleSince ?? now;
    if (note.waits !== undefined) return { ...entry, working: declaredMark({ ...note, idleSince }, now, stallMs, judged) };
    const marked = backgroundMark({ ...note, idleSince }, background, now);
    if (background === "over" && marked.stallReason === BACKGROUND_GONE) return { ...entry, working: withoutKeys(marked, "waiting") };
    if (background === "live" || note.waitingOn !== undefined) return { ...entry, working: undeclaredMark(marked, now, stallMs) };
    const plain = withoutKeys(marked, "waiting");
    return { ...entry, working: { ...plain, ...(now - idleSince >= stallMs ? { stalled: true } : {}) } };
  });
}

/**
 * The background mark of an idle run's note, at `now`: `live` clears the mark, since work that runs wakes the worker; `none` and `over` start its clock, and once
 * the clock has run for {@link BACKGROUND_GONE_MS} mark the run stalled with {@link BACKGROUND_GONE} and say it has been resumed, at most once; null (neither the
 * transcript nor the pane can be read) changes nothing, so the idle clock alone decides, as it always did. PURE.
 */
function backgroundMark(note: WorkingNote, background: Background, now: number): WorkingNote {
  if (background === null) return note;
  const rest = withoutKeys(note, "noBackgroundSince", "stallReason", "stalled", "resumed");
  if (background === "live") return rest;
  const since = note.noBackgroundSince ?? now;
  if (now - since < BACKGROUND_GONE_MS) return { ...note, noBackgroundSince: since };
  return { ...note, noBackgroundSince: since, stalled: true, stallReason: BACKGROUND_GONE, resumed: true };
}

/**
 * The entry as its end leaves it, before the fields its outcome decides:
 *
 * A working note is a running run's: the outcome it ended on replaces it. A pull request outcome says whether the run is partial, a `done` says nothing
 * remains to build and drops the declaration (A11-173), and any other keeps what the run had: a review round's `reviewed` says nothing of it.
 * The heads of its pull requests belong to the outcome it replaces: the end of this run records its own (A11-153).
 * The idle clock and the board's resume prompt (A11-279) are a running run's too.
 * So is a hold on the spent allowance (A11-434): a run that ended is not waiting on it.
 *
 * A talk session that ends on a pull request outcome is that run again, not a review round: the list it borrowed to keep them linked goes.
 * A stand-off round (A11-290) that ends on anything but `reviewed` (a stop that names an item of the list, a crash) has ended its route: the stand-off is done, so a later conflict or check round of the run is no stand-off round.
 * @param entry the run that ended
 * @param outcome how the run ended
 */
export function endedRestOf(entry: Entry, outcome: Outcome) {
  const kept = withoutKeys(entry, "session", "working", "declined", "prompt", "partial", "talk", "talkFrom", "outcomeHeads", "outcomeBlocks", "pullHeads", "sessionNote", "handedBack", "stoppedForUpdate", "idleSince", "idleBackground", "resume", "allowance", "loginHeld");
  const borrowed = entry.talk && entry.talkFrom?.review === undefined && (outcome.kind === "draft-pr" || outcome.kind === "ready-pr");
  const unborrowed = withoutKeys(kept, "review");
  const roundEnded = outcome.kind !== "reviewed" && (kept.standoff?.stage === "planner" || kept.standoff?.stage === "worker");
  const settled = roundEnded && kept.standoff !== undefined ? { ...kept, standoff: { ...kept.standoff, stage: "done" as const } } : kept;
  return borrowed ? { ...unborrowed, ...(settled.standoff === undefined ? {} : { standoff: settled.standoff }) } : settled;
}

/**
 * The ticket has its plan: it goes back on the queue, where it was, to be worked with its own model and effort. A planning run leaves nothing
 * behind but the mark that its plan was decided for the person; `unattended` is false for a plan that reached the ticket some other way.
 */
export function planDone(queue: Queue, key: string, { unattended = true, now }: { unattended?: boolean; now?: number } = {}): Queue {
  // The choice it was planned with and what its blockers gave its planner are kept (A11-167): a plan that goes stale is written again on the same choice, and the findings are not read twice. What their pull requests declared is kept too (A11-206), so a run does not wait a sweep for it again.
  // A stale plan written again leaves a run that had these before it: the record of the move it made, the plan steps merged and the overlap a person started it past (A11-167). The fallbacks the board took are kept, so none is taken twice (A11-490).
  const planned = replace(queue, key, ({ ticket, repos, model, effort, queuedAt, blockers, plan, learned, blockersDeclared, plannedAgainst, movedFrom, steps, continues, stepBase, overlapOverride, brokenBlockers, fallbacks, refiled }) =>
    ({ ticket, repos, model, effort, ...(unattended ? { planned: true } : {}), ...(plan ? { plannedWith: plan } : {}), ...(learned ? { learned } : {}), ...(blockersDeclared ? { blockersDeclared } : {}), ...(plannedAgainst ? { plannedAgainst } : {}),
      ...(movedFrom ? { movedFrom } : {}), ...(refiled ? { refiled } : {}), ...(steps ? { steps } : {}), ...(continues ? { continues } : {}), ...(stepBase ? { stepBase } : {}), ...(overlapOverride ? { overlapOverride } : {}), ...(brokenBlockers ? { brokenBlockers } : {}), ...(fallbacks ? { fallbacks } : {}), phase: "queued", queuedAt, ...(blockers ? { blockers } : {}) }));
  const entry = find(queue, key);
  // The plan is attached to the ticket's own page, so that is the link (the tracker contract does not return the attachment's address).
  return entry === undefined ? planned : logEvent(planned, key, now, { kind: "planned", link: entry.ticket.url ?? null });
}

/**
 * Record the paths each queued run's plan declares, for each run whose plan was read, and clear why it could not be (`pathsFailure`). A run that has
 * started keeps what it started with. `stepPaths` is the paths each step section of the plan lists, by step number, for a plan that has any (A11-175); a plan read again that has none drops what was recorded.
 */
export function recordPaths(queue: Queue, paths: ReadonlyMap<string, readonly string[]>, stepPaths: ReadonlyMap<string, Readonly<Record<string, readonly string[]>>> = new Map()): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const found = paths.get(entry.ticket.key);
    if (entry.phase !== "queued" || found === undefined) return entry;
    const rest = withoutKeys(entry, "pathsFailure", "pathsRetryAt", "stepPaths");
    const ofSteps = stepPaths.get(entry.ticket.key);
    return { ...rest, paths: found, ...(ofSteps === undefined || Object.keys(ofSteps).length === 0 ? {} : { stepPaths: ofSteps }) };
  }) };
}

/**
 * Record why a finished run's reviewer verdict is not on its pull request (A11-83), or clear it with `undefined` once one is. `retryAt` is when the pool next starts a fresh reviewer for it (A11-485), absent when none is scheduled;
 * it is cleared with the reason.
 */
export function recordVerdictNotPosted(queue: Queue, key: string, reason: string | undefined, retryAt?: number): Queue {
  return replace(queue, key, (entry) => {
    if (entry.phase !== "finished") return entry;
    const rest = withoutKeys(entry, "verdictNotPosted", "verdictRetryAt");
    if (reason === undefined) return rest;
    return { ...rest, verdictNotPosted: reason, ...(retryAt === undefined ? {} : { verdictRetryAt: retryAt }) };
  });
}
