/**
 * The reading of `main`'s colour: whether `main` is red now, since when, and every red window in the run list behind it, read from the trunk workflow's runs on main through the code host.
 */
import { rows } from "../plugins/rows.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";

type MainRun = { conclusion: string | null; created_at: string; databaseId?: number; id?: number; };

export type MainColour = {
    readable: boolean; red: boolean; since: string | null; hours: number | null;
    atLeast: boolean; firstFailing: string | null; why: string | null;
    windows: { since: string; until: string | null; hours: number; open: boolean; }[];
    examined: number; pageBeginsMidRed: boolean; inFlight?: number;
};

/**
 * The code host's own runner: `gh` as this process's account, its stderr let through and its answer trimmed, as `execFileSync` gave it.
 * @param args the arguments to `gh`
 */
const defaultRun: RowsRun = (args) => rows().runnerWith({})(args).trim();

/**
 * A run is stamped `created_at` when it is registered, not when it queues, so a backed-up runner pool cannot inflate the lag: a lag above two hours means no run was created while main moved.
 * Only a workflow that runs on every push to main can be read this way; a workflow with a `paths:` or branch filter can sit un-run by design and needs a different question, not a bigger number.
 */
const STOPPED_AFTER_LAG_HOURS = 2;

/**
 * How many of a workflow's runs on main `mainColour` reads: one page. Named because the weekly figure's window
 * states it, and a window naming a different count from the query would be a second copy of one fact.
 */
export const RUNS_PAGE_SIZE = 20;

/**
 * Main's colour and how long since its last success, or why it cannot say.
 *
 * The default workflow is `trunk`, not the renamed `trunk-guard`: GitHub keeps a renamed workflow addressable by its old path, so the old name returns a confident green from a run history that stopped at the rename, and with the larger sample. The empty-list and error guards do not catch that case, which is why the staleness check exists rather than a better default alone.
 * An unreadable main is not a green one and must not return the same object, or six hours of failing `gh` would read as six quiet hours at exit 0.
 * `windows` answers what main has done since the last read, which a watch at any interval can answer; `red` answers only whether main is red now.
 * An empty run list is not a green main either: a renamed or never-triggered workflow answers the question no more than a 502 does.
 * A run list older than main's own tip is not green either, since a renamed workflow still answers with its frozen history; an unknown tip makes the guard decline to speak, so the list is used as it stands.
 * @param given the repository, and optionally the workflow, the clock and the function that runs `gh`
 * @param given.repo the repository whose main is read
 * @param given.workflow the workflow whose runs are read, without `.yml`
 * @param given.now the instant ages are measured from
 * @param given.run the function that runs `gh`
 */
export function mainColour({ repo, workflow = "trunk", now = new Date(), run = defaultRun }: { repo: string; workflow?: string; now?: Date; run?: typeof defaultRun; }): MainColour {
  const read = readRunsOnMain({ repo, workflow, run });
  if ("why" in read) return unreadableColour(read.why);
  const sequence = redWindows(read.runs, now);
  const newestFirst = newestFirstOf(read.runs);
  if (newestFirst.length === 0) return unreadableColour(`${workflow} reports no runs on main at all`);
  if (runsHaveStopped({ newestRunAt: newestFirst[0].created_at, mainTipAt: mainTipCommittedAt(repo, run) }) === true) return unreadableColour(staleWhy(workflow));
  const { completed, inFlight } = splitByCompletion(newestFirst);
  if (completed.length === 0) return { ...unreadableColour(noneCompletedWhy(workflow, inFlight)), inFlight };
  if (completed[0].conclusion !== "failure") return greenColour({ sequence, inFlight });
  return redColour({ sequence, completed, inFlight, now, repo, run });
}

function readRunsOnMain({ repo, workflow, run }: { repo: string; workflow: string; run: typeof defaultRun; }): { runs: MainRun[]; } | { why: string; } {
  try {
    return { runs: rows().workflowRunsOnMain({ repo, workflow: `${workflow}.yml`, perPage: RUNS_PAGE_SIZE, run }) };
  } catch (cause) {
    return { why: `could not read ${workflow}'s runs: ${cause instanceof Error ? cause.message : String(cause)}` };
  }
}

function unreadableColour(why: string): MainColour {
  return { readable: false, red: false, since: null, hours: null, atLeast: false, firstFailing: null,
    windows: [], examined: 0, pageBeginsMidRed: false, why };
}

function newestFirstOf(runs: MainRun[]): MainRun[] {
  return [...runs].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

function staleWhy(workflow: string): string {
  return `${workflow}'s newest run on main is older than main's own tip commit, so it has stopped `
    + `seeing main -- a renamed or deleted workflow still answers with its frozen history (#1154)`;
}

function noneCompletedWhy(workflow: string, inFlight: number): string {
  return `${workflow} has ${inFlight} run(s) on main and NONE of them has completed, so nothing here `
    + `says what main's colour is -- a run that has not finished is not a green one (#1263)`;
}

function greenColour({ sequence, inFlight }: { sequence: ReturnType<typeof redWindows>; inFlight: number; }): MainColour {
  return { readable: true, red: false, since: null, hours: null, atLeast: false, firstFailing: null,
    why: null, inFlight, ...sequence };
}

function redColour({ sequence, completed, inFlight, now, repo, run }: { sequence: ReturnType<typeof redWindows>; completed: MainRun[]; inFlight: number; now: Date; repo: string; run: typeof defaultRun; }): MainColour {
  return {
    ...sequence,
    readable: true,
    red: true,
    inFlight,
    ...streakOf({ completed, now, repo, run }),
    why: null,
  };
}

function streakOf({ completed, now, repo, run }: { completed: MainRun[]; now: Date; repo: string; run: typeof defaultRun; }) {
  const { oldest, hours, atLeast } = redStreak(completed, now);
  const id = oldest.databaseId ?? oldest.id;
  return {
    since: oldest.created_at,
    hours: Math.round(hours * 10) / 10,
    atLeast,
    firstFailing: id === undefined ? null : firstFailingAssertion(id, { repo, run }),
  };
}

/**
 * Every red window in the run list, oldest first. Main's colour is a sequence, not a sample: `mainColour` answers whether main is red now, and a watch at any interval cannot see a break shorter than that interval.
 *
 * A sampling watch that misses produces a green record across a window in which main was broken, and "silent when clean" and "silent because it did not look" render identically in a log. The run list holds every conclusion whether or not anyone was looking, so a read at any interval can report every window since the last one.
 *
 * Three things are not windows, and each would otherwise be counted as zero red:
 *
 * - **A window still open at the read** is counted to `now` and carries `open: true`. Summed naively it contributes nothing or is dropped for having no close, so the worst state reports as the best.
 * - **A run still in flight neither opens nor closes a window.** It is not a failure and it is not a success, and treating it as either invents an edge.
 * - **A gap in the runs is not green.** `trunk` runs on merges, so six hours with no merge is six hours of unknown, with no evidence either way. `examined` is returned so a caller can say how many runs it read rather than report a clean sheet it did not earn. A field empty by construction is not evidence of absence.
 *
 * A page that begins mid-red clips its first window, and the clip is invisible in the numbers. The bound is readable without paginating: if the oldest settled run in the page is a failure, the page starts mid-red and the window's start is unknown. It is named `pageBeginsMidRed`, not `atLeast`, because `mainColour`'s `atLeast` means the streak may be older, and one object cannot carry both.
 * @param runs the runs on main, with their conclusions and creation times
 * @param now the instant an open window is measured to
 */
export function redWindows(runs: { conclusion?: string | null; created_at: string; }[], now: Date): {
    windows: { since: string; until: string | null; hours: number; open: boolean; }[];
    examined: number; pageBeginsMidRed: boolean;
} {
  const settled = [...runs]
    .filter((r) => r.conclusion === "failure" || r.conclusion === "success")
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const windows = windowsOf(settled, now);
  const pageBeginsMidRed = settled.length > 0 && settled[0].conclusion === "failure";
  return { windows, examined: settled.length, pageBeginsMidRed };
}

function windowsOf(settled: Parameters<typeof redWindows>[0], now: Date) {
  const windows = [];
  let openedAt: string | null = null;
  for (const run of settled) {
    if (run.conclusion === "failure" && openedAt === null) openedAt = run.created_at;
    if (run.conclusion === "success" && openedAt !== null) {
      windows.push(closedWindow(openedAt, run.created_at));
      openedAt = null;
    }
  }
  return openedAt === null ? windows : [...windows, openWindow(openedAt, now)];
}

function closedWindow(since: string, until: string) {
  return { since, until, open: false, hours: hoursBetween(since, until) };
}

function openWindow(since: string, now: Date) {
  return { since, until: null, open: true, hours: hoursBetween(since, now.toISOString()) };
}

/**
 * Hours from one instant to another, to one decimal.
 * @param from the earlier instant
 * @param to the later instant
 * @returns the hours between them
 */
function hoursBetween(from: string, to: string): number {
  return Math.round(((Date.parse(to) - Date.parse(from)) / 3_600_000) * 10) / 10;
}

/**
 * The first `not ok <n> - <name>` line in a run's failing log, or `null`.
 *
 * Red names the first failing test rather than the job, because two jobs can both read as failing for different assertions.
 * `null` reads as "the log did not name one", which is a different report from "the job failed", so the caller prints it as such rather than falling back to the job name.
 * @param runId the run's database id
 * @param given the repository and the function that runs `gh`
 * @param given.repo the repository the run belongs to
 * @param given.run the function that runs `gh`
 */
export function firstFailingAssertion(runId: number, { repo, run = defaultRun }: { repo: string; run?: typeof defaultRun; }): string | null {
  try {
    return failedAssertionIn(rows().failedLogOfRun(repo, runId, run));
  } catch (cause) {
    void cause;
    return null;
  }
}

function failedAssertionIn(log: string): string | null {
  const line = log.split("\n").find((logLine) => /\bnot ok [0-9]+ - /.test(logLine));
  return line ? line.slice(line.indexOf("not ok")).trim() : null;
}

/**
 * How stale this run list is, measured against a source the workflow cannot freeze -- `null` when unknown.
 *
 * The comparison is main's own tip commit, not a clock. A threshold on age alone cries wolf on a
 * genuinely quiet weekend, because `trunk` runs on merges and a repo with no merges truthfully has no new
 * runs. Main's tip moving without the workflow running is a different statement and it is the true one:
 * **this workflow is not seeing main any more.** It is silent in a quiet period by construction.
 *
 * The two facts come from different GitHub subsystems (git data and Actions), so the frozen-entity failure
 * cannot produce both halves. A shared source would only prove the source agrees with itself.
 *
 * @param given the run list's newest run, the tip's date and the lag that counts as stopped
 * @param given.newestRunAt when the newest run was created
 * @param given.mainTipAt when main's tip commit landed, or `null` when it could not be read
 * @param given.lagHours how far the tip may lead the newest run before the list has stopped
 * @returns `null` when main's tip could not be read -- unknown is not "fine"
 */
export function runsHaveStopped({ newestRunAt, mainTipAt, lagHours = STOPPED_AFTER_LAG_HOURS }: { newestRunAt: string; mainTipAt: string | null; lagHours?: number; }): boolean | null {
  if (!mainTipAt) return null;
  const lag = (Date.parse(mainTipAt) - Date.parse(newestRunAt)) / 3_600_000;
  return Number.isFinite(lag) ? lag > lagHours : null;
}

/**
 * When main's tip commit landed, or `null` when it could not be read.
 *
 * A failed read must not be reported as "not stale": the caller treats `null` as unknown rather than as
 * a pass, because an unreadable main and a green main must never return the same thing.
 * @param repo the repository whose tip is read
 * @param run the function that runs `gh`
 */
function mainTipCommittedAt(repo: string, run: typeof defaultRun): string | null {
  try {
    return rows().mainTipDateOf({ repo, run });
  } catch {
    return null;
  }
}

/**
 * The runs that have finished, and a count of those that have not.
 *
 * An in-flight run's conclusion is `null`, which is not `"failure"`, so reading the newest run's conclusion lets any run newer than the last completed one mask a red main. A ghost run (queued, with no jobs, never completing, and outliving its deleted branch) would mask it for ever.
 *
 * `inFlight` is reported ALONGSIDE the colour rather than replacing it. Deciding "cannot say" whenever
 * anything is running would silence the clock most of the day: the newest COMPLETED run is a real answer about main, and the in-flight one is a real fact about what is not in it yet. Only when NOTHING has completed is there no answer to give.
 *
 * Completion is `conclusion != null`, not `status === "completed"`: GitHub gives a finished run a
 * conclusion (`cancelled` and `skipped` included) and an unfinished one `null`, so the conclusion alone
 * answers it.
 * @param runs the runs on main, newest first
 */
function splitByCompletion(runs: { conclusion: string | null; created_at: string; databaseId?: number; id?: number; }[]) {
  const completed = runs.filter((r) => r.conclusion !== null && r.conclusion !== undefined);
  return { completed, inFlight: runs.length - completed.length };
}

/**
 * The red streak: the first failure after the last success, and how long ago it began.
 *
 * Not the newest failure, which understates every streak longer than one run. `atLeast` is true when no
 * success appears in the page at all, so the oldest run here is a page boundary rather than the start of
 * the streak and the figure is a lower bound; carrying that to the caller stops a bound being printed as an
 * exact number.
 * The caller passes completed runs only: an in-flight run has no conclusion, so it would sit inside the streak and be named as its start.
 * @param completed the completed runs on main, newest first
 * @param now the instant the streak is measured to
 */
function redStreak(completed: { conclusion: string | null; created_at: string; databaseId?: number; id?: number; }[], now: Date) {
  const lastSuccess = completed.findIndex((r) => r.conclusion === "success");
  const atLeast = lastSuccess === -1;
  const streak = atLeast ? completed : completed.slice(0, lastSuccess);
  const oldest = streak[streak.length - 1];
  return { oldest, atLeast, hours: (now.getTime() - Date.parse(oldest.created_at)) / 3_600_000 };
}
