/** The notes the board shows on a run's row: its worker's working note, a verdict or a retarget still owed, and the override of an overlap. */
import { currentProviderWait } from "../../claude-account/current-provider-wait.ts";
import { openPulls, type ViewEntry } from "../view-types-and-filters.ts";
import { untilOf } from "../waits/wait-deadline.ts";
import type { WorkingNote } from "./run-notes.types.ts";

/**
 * The note a running run shows from its worker's `working` outcome: its reason, which says what of its own is still running; `Waiting on background work`
 * when the board reads the run as waiting on it (A11-236), with how long it has, counted from the outcome's time, when `now` is given, and the job it named
 * in place of the reason; or, once its agent has sat idle with no newer outcome for `tickets.stallMinutes`, or past the end of its wait, that it has stalled,
 * with that reason. A wait ends its words with when it ends, `, until 16:30` ({@link untilOf}). Null for any other run. A waiting run's status is Waiting ({@link workStatus}), a stalled run's stays In progress:
 * nothing is asked of a person, and a stalled run is only flagged so it is not forgotten.
 * A wait the worker declared reads as the board last read it, which the poll stored on the note, such as `Waiting on fleet job 123 (4 of 6 pages, about 20 min)`.
 * `stallReason` is queue.ts's BACKGROUND_GONE when the pane showed no background work; it is read here as text.
 * @param entry the run
 * @param now the time the note is read at, in milliseconds, when the wait's length is shown
 */
export function workingNote(entry: ViewEntry, now?: number): WorkingNote | null {
  const note = entry.working;
  if (note === undefined || entry.phase !== "running") return null;
  if (note.stalled === true) {
    return { text: `Stalled: ${note.stallReason ?? "idle with no newer outcome"} since it said: ${note.reason}`, stalled: true, waiting: false };
  }
  if (note.waiting !== true) return { text: note.reason, stalled: false, waiting: false };
  if (note.waitText !== undefined) return { text: `${note.waitText}${untilOf(note)}`, stalled: false, waiting: true };
  const lasted = now === undefined || note.at === undefined ? "" : ` for ${waitedFor(now - note.at)}`;
  return { text: `Waiting on background work${lasted}: ${note.waitingOn ?? note.reason}${untilOf(note)}`, stalled: false, waiting: true };
}

/**
 * The line a running run shows while the model provider has not answered it, or null. PURE.
 * @param entry the run
 */
export function providerNote(entry: ViewEntry): string | null {
  const wait = currentProviderWait(entry);
  if (wait === undefined || entry.phase !== "running") return null;
  const told = wait.tries === 0 ? "" : `, ${wait.tries} so far, the last at ${new Date(wait.at).toISOString().slice(11, 16)}Z`;
  return `Waiting for the model provider: the worker is told to carry on after a wait${told}`;
}

/**
 * How long a wait has run, as the board says a duration: `5 min`, `1 h 28 min`. PURE.
 * @param ms the length of the wait in milliseconds
 */
function waitedFor(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * The line the board shows for a finished run whose reviewer's verdict is not on one of its pull requests, or null when every verdict is.
 * The run's status does not change for it: no person is waited on, since the pool starts a fresh reviewer for the head every fifteen minutes until its verdict is posted, and the line says when the next one is.
 * Only an open pull request is owed a verdict: the pool clears the line only when it watches the run, and it stops watching one whose pull requests have all merged or closed, so the line it last
 * recorded would otherwise stay on the run, and the `unrouted-human-wait` signal, which reads this, would list it for good.
 * @param entry the run
 */
export function verdictNote(entry: ViewEntry): string | null {
  return entry.phase === "finished" && entry.verdictNotPosted !== undefined && openPulls(entry).length > 0 ? entry.verdictNotPosted : null;
}

/**
 * The line the board shows for a finished run with a stacked pull request whose base needs saying, one per pull request, or null when none does.
 * The run's status does not change for it: a person reads what is needed, and the sweep clears it once the base is current.
 * @param entry the run
 */
export function retargetNote(entry: ViewEntry): string | null {
  const notes = entry.phase === "finished" ? Object.values(entry.retargets ?? {}) : [];
  return notes.length > 0 ? notes.join("; ") : null;
}

/**
 * The note a run started past its overlap keeps on its row, for as long as it is on the board: which run it overlapped, and where, such as
 * "Started anyway: it overlapped A11-98 #12 on src/pool.ts; a person overrode the wait". Null for a run started any other way. PURE.
 * @param entry the run
 */
export function overrideNote(entry: ViewEntry): string | null {
  const override = entry.overlapOverride;
  if (override === undefined) return null;
  const pull = override.pull === null ? "" : ` #${override.pull}`;
  const where = override.path === null ? "before its changed files were read" : `on ${override.path}`;
  return `Started anyway: it overlapped ${override.holder}${pull} ${where}; a person overrode the wait`;
}
