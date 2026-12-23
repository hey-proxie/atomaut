#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: org-watch -- the org's clock. Hourly by default; `--weekly` renders the cost table.
/**
 * One script serves both cadences: the weekly table and the hourly watch ask the same four questions of the same API, and a second script would copy those queries.
 */
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { rows } from "./plugins/rows.ts";

/** Exit codes are the contract: 0 nothing needs attention, 1 something does, 2 could not ask. */
export const EXIT = { QUIET: 0, ATTENTION: 1, CANNOT_ASK: 2 };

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
 * THE TABLE'S ROWS, DECLARED ONCE -- the baseline, the target, and which direction is better.
 *
 * Two baselines differ from the CI Reset plan's, because later decisions moved them: a target inherited from a table rather than from the decisions that followed it is unreachable by construction.
 * The workflows target is 13, not the plan's 10: the two board workflows stay, and `auto-arm.yml` stays because drafts cannot be armed and it hosts the update-branch train.
 * The `redHours` label carries no word for attendance: its value is raw red-hours from `mainColour`, which knows nothing about who was looking, and its baseline stays 27.8 because it is the same measurement.
 *
 * `better: "down"` means a smaller number is the improvement. It is declared rather than inferred from
 * whether baseline exceeds target, because the two coincide today and would stop coinciding the moment a
 * metric passed its target -- at which point an inferred direction silently inverts.
 */
export const METRICS: { key: string; label: string; baseline: string; target: string; better: "up" | "down"; }[] = [
  { key: "runsPerMerge", label: "workflow runs per merge", baseline: "17.2", target: "<= 3", better: "down" },
  { key: "passRate", label: "`ci` pass rate on pull requests, cancelled excluded", baseline: "72%", target: ">= 80%", better: "up" },
  { key: "nonProductRed", label: "red PRs whose failing job is NOT a product test", baseline: "2 in 3", target: "0", better: "down" },
  { key: "wallTime", label: "`ci` wall time on a pull request", baseline: "~2 min", target: "<= 5 min", better: "down" },
  { key: "repoReadingTests", label: "test files that read the repo rather than the product", baseline: "207", target: "<= 20", better: "down" },
  { key: "workflows", label: "workflows", baseline: "19", target: "13", better: "down" },
  { key: "redHours", label: "`main` red for N hours", baseline: "27.8", target: "0", better: "down" },
];

/**
 * `ci`'s pass rate on pull requests, CANCELLED EXCLUDED -- and the rendered line says so.
 *
 * 107 of 9 September's 602 `ci` runs cancelled themselves. A pass rate computed over
 * `conclusion !== "success"` reads **59%**; over failures only, **72%**. Both are arithmetic on the same
 * data and only one answers "does `ci` pass", so the exclusion is in the function AND in the line it
 * renders -- a reader who does not know which convention was used cannot use the number.
 *
 * AN ALL-CANCELLED POPULATION RETURNS `null`, NOT 100% OR 0%. Every run cancelled means `ci` was never
 * asked, and both of those numbers are confident answers to a question nobody put.
 * @param runs the `ci` runs on pull requests, each with its conclusion
 */
export function passRate(runs: { conclusion: string | null; }[]): { value: string | null; examined: number; denominator: string; note: string; } {
  const cancelled = runs.filter((r) => r.conclusion === "cancelled").length;
  const counted = runs.filter((r) => r.conclusion === "success" || r.conclusion === "failure");
  const successes = counted.filter((r) => r.conclusion === "success").length;
  const note = `cancelled excluded (${cancelled} of ${runs.length})`;
  if (counted.length === 0) {
    return { value: null, examined: runs.length, denominator: "0 runs that either passed or failed", note };
  }
  return {
    value: `${Math.round((successes / counted.length) * 100)}%`,
    examined: runs.length,
    denominator: `${successes}/${counted.length} runs`,
    note,
  };
}

/**
 * How many of a workflow's runs on main `mainColour` reads: one page. Named because the weekly figure's window
 * states it, and a window naming a different count from the query would be a second copy of one fact.
 */
export const RUNS_PAGE_SIZE = 20;

/**
 * The open PRs' checks, counted by conclusion, and the ones that need a person.
 *
 * A PR is NAMED when it carries a failing check; the count alone is the summary and the names are the
 * action. A refused read is passed as `null`, never `[]`, because an empty list reads as an empty queue: a refused `gh` exits non-zero with empty output, so a caller that keeps the exit status can tell the two apart.
 * An empty queue is still `examined: 0` and fine; answering `refused` whenever unsure would block every quiet morning.
 * It is one of the unreadable reads (a 502, an empty list, a stopped list) that must not return what a healthy read returns.
 * @param prs the open PRs with their checks, or `null` when the read was refused
 */
export function queueReport(prs: { number: number; checks: { name: string; conclusion: string | null; status: string; }[]; }[] |
    null): {
    refused: boolean; counts: Record<string, number>;
    failing: { number: number; jobs: string[]; }[]; examined: number | null; why?: string;
} {
  if (prs === null) {
    return { refused: true, counts: {}, failing: [], examined: null,
      why: "the queue could not be read -- a refused `gh` call exits non-zero with empty output, so this "
        + "is NOT an empty queue and must not be reported as one (#1286)" };
  }
  const counts: Record<string, number> = {};
  const failing = [];
  for (const pr of prs) {
    for (const [key, n] of Object.entries(byConclusion(pr.checks))) counts[key] = (counts[key] ?? 0) + n;
    const jobs = pr.checks.filter((c) => c.conclusion === "failure").map((c) => c.name);
    if (jobs.length > 0) failing.push({ number: pr.number, jobs });
  }
  return { refused: false, counts, failing, examined: prs.length };
}

/**
 * The queue, aggregated by conclusion. Never `head`, `tail` or `grep -v` first and then a conclusion over the remainder: that turns a partial read into an apparently exhaustive one.
 * Newest per name is deliberately not done here: this takes the checks it is given, and the caller that reads them from the API owns that narrowing, since two narrowings in one function is how a superseded run came to be counted twice.
 * @param checks the checks to count, as the API gives them
 */
export function byConclusion(checks: { name?: string; conclusion?: string | null; status?: string | null; }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const check of checks) {
    counts[outcomeOf(check)] = (counts[outcomeOf(check)] ?? 0) + 1;
  }
  return counts;
}

/**
 * One check's outcome, normalised, because the same question has three spellings across `gh`'s own sources:
 *
 * ```
 * gh api .../check-runs        conclusion: null        status: "in_progress"   lower case
 * gh run list --json           conclusion: ""          status: "in_progress"   lower case
 * gh pr list statusCheckRollup conclusion: "SKIPPED"   status: "COMPLETED"     UPPER CASE
 * ```
 *
 * Two traps, and this function exists for both. `??` falls back on `null` and **not** on `""`, so the
 * middle row buckets under the empty string -- a count labelled with nothing, which reads as a category
 * nobody recognises rather than as the pending run it is. And the third row makes `SUCCESS` and `success`
 * two buckets of the same outcome, so a population split across sources sums correctly and reports wrongly.
 *
 * A counter whose whole job is "count the population by outcome" must not invent an outcome, and the
 * empty-string bucket is exactly that. Lower-cased and emptiness-tolerant here, once, rather than at each
 * of the three call sites this will grow.
 * @param check the check, as either source reports it
 * @param check.conclusion the check's conclusion, which is `null` or empty while it runs
 * @param check.status the check's status
 */
function outcomeOf({ conclusion, status }: { conclusion?: string | null; status?: string | null; }): string {
  const present = (value: string | null | undefined) =>
    (typeof value === "string" && value.trim() !== "" ? value.trim().toLowerCase() : null);
  return present(conclusion) ?? present(status) ?? "unknown";
}

/**
 * Utilisation. **An engineer with no open PR and no ready row in their lane is a finding**, and
 * the row it produces is a re-ordering rather than a message: telling somebody they are idle when their
 * lane is empty is a report about the board, not about them.
 *
 * The two states are deliberately distinguished. `idle` means there IS work and they are not on it;
 * `starved` means there is not, which is the board's problem.
 * @param engineers each engineer's open PRs and ready rows in their lane
 */
export function utilisation(engineers: { session: string; openPrs: number; readyRows: number; }[]): { idle: string[]; starved: string[]; examined: number; } {
  return {
    idle: engineers.filter((e) => e.openPrs === 0 && e.readyRows > 0).map((e) => e.session),
    starved: engineers.filter((e) => e.openPrs === 0 && e.readyRows === 0).map((e) => e.session),
    examined: engineers.length,
  };
}

/**
 * The board deadline. The hand-written summary must exist by **07:15 London**; unwritten after
 * **06:15** is the most urgent item this script can report.
 *
 * Pure over a London wall-clock time and whether the summary exists, so the hour arithmetic is tested
 * rather than the clock. The caller converts; this decides. A timezone conversion inside a decision is how
 * a deadline comes to be measured in the wrong hour twice a year.
 * @param clock the London wall-clock time, and whether the summary is written
 * @param clock.londonHour the hour in London, 0 to 23
 * @param clock.londonMinute the minute in London
 * @param clock.written whether the hand-written summary exists
 * @returns the report, or `null` when nothing needs saying
 */
export function boardDeadline({ londonHour, londonMinute, written }: { londonHour: number; londonMinute: number; written: boolean; }): string | null {
  if (written) return null;
  const minutes = londonHour * 60 + londonMinute;
  if (minutes < 6 * 60 + 15) return null;
  const deadline = 7 * 60 + 15;
  return minutes >= deadline
    ? `THE BOARD SUMMARY IS LATE -- unwritten at ${pad(londonHour)}:${pad(londonMinute)} London, past 07:15.`
    : `THE BOARD SUMMARY IS UNWRITTEN at ${pad(londonHour)}:${pad(londonMinute)} London -- due 07:15. `
      + "This is the most urgent item on this watch.";
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Runs the watch, or prints the weekly table with `--weekly`.
 *
 * Reads 2 to 4 (`queueReport`, `utilisation`, `boardDeadline`) are not wired into this path yet: they are built and tested as pure decisions, and their `gh` readers are the remaining half of #912. A watch that silently reported on one of its four questions would be the shape this row exists to end.
 * Exit 2 means the watch could not ask, which is a fact about the watch and not about main, so it must stay distinct from exit 1: a caller could never separate `could not ask` from `main is red` otherwise.
 */
function main() {
  const { weekly } = parseArgs();
  const repo = process.env.GITHUB_REPOSITORY ?? homeProjectDeclaration().repo;
  const colour = mainColour({ repo });
  if (weekly) {
    process.stdout.write(`${renderTable({
      redHours: weeklyRedHoursFigure(colour),
    })}\n`);
    process.exitCode = EXIT.QUIET;
    return;
  }
  const lines = watchReport({ colour });
  if (lines.length === 0) {
    process.exitCode = EXIT.QUIET;
    return;
  }
  process.stdout.write(`${lines.join("\n")}\n`);
  process.exitCode = colour.readable ? EXIT.ATTENTION : EXIT.CANNOT_ASK;
}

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
export function mainColour({ repo, workflow = "trunk", now = new Date(), run = defaultRun }: { repo: string; workflow?: string; now?: Date; run?: typeof defaultRun; }): {
    readable: boolean; red: boolean; since: string | null; hours: number | null;
    atLeast: boolean; firstFailing: string | null; why: string | null;
    windows: { since: string; until: string | null; hours: number; open: boolean; }[];
    examined: number; pageBeginsMidRed: boolean; inFlight?: number;
} {
  let runs: { conclusion: string | null; created_at: string; databaseId?: number; id?: number; }[];
  try {
    runs = rows().workflowRunsOnMain({ repo, workflow: `${workflow}.yml`, perPage: RUNS_PAGE_SIZE, run });
  } catch (cause) {
    return { readable: false, red: false, since: null, hours: null, atLeast: false, firstFailing: null,
      windows: [], examined: 0, pageBeginsMidRed: false,
      why: `could not read ${workflow}'s runs: ${cause instanceof Error ? cause.message : String(cause)}` };
  }
  const sequence = redWindows(runs, now);
  const newestFirst = [...runs].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  if (newestFirst.length === 0) {
    return { readable: false, red: false, since: null, hours: null, atLeast: false, firstFailing: null,
      windows: [], examined: 0, pageBeginsMidRed: false,
      why: `${workflow} reports no runs on main at all` };
  }
  const stopped = runsHaveStopped({ newestRunAt: newestFirst[0].created_at,
    mainTipAt: mainTipCommittedAt(repo, run) });
  if (stopped === true) {
    return { readable: false, red: false, since: null, hours: null, atLeast: false, firstFailing: null,
      windows: [], examined: 0, pageBeginsMidRed: false,
      why: `${workflow}'s newest run on main is older than main's own tip commit, so it has stopped `
        + `seeing main -- a renamed or deleted workflow still answers with its frozen history (#1154)` };
  }
  const { completed, inFlight } = splitByCompletion(newestFirst);
  if (completed.length === 0) {
    return { readable: false, red: false, since: null, hours: null, atLeast: false, firstFailing: null,
      windows: [], examined: 0, pageBeginsMidRed: false, inFlight,
      why: `${workflow} has ${inFlight} run(s) on main and NONE of them has completed, so nothing here `
        + `says what main's colour is -- a run that has not finished is not a green one (#1263)` };
  }
  if (completed[0].conclusion !== "failure") {
    return { readable: true, red: false, since: null, hours: null, atLeast: false, firstFailing: null,
      why: null, inFlight, ...sequence };
  }
  const { oldest, hours, atLeast } = redStreak(completed, now);
  const id = oldest.databaseId ?? oldest.id;
  return {
    ...sequence,
    readable: true,
    red: true,
    inFlight,
    since: oldest.created_at,
    hours: Math.round(hours * 10) / 10,
    atLeast,
    firstFailing: id === undefined ? null : firstFailingAssertion(id, { repo, run }),
    why: null,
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
  const windows = [];
  let openedAt: string | null = null;
  for (const run of settled) {
    if (run.conclusion === "failure" && openedAt === null) openedAt = run.created_at;
    if (run.conclusion === "success" && openedAt !== null) {
      windows.push({ since: openedAt, until: run.created_at, open: false,
        hours: hoursBetween(openedAt, run.created_at) });
      openedAt = null;
    }
  }
  if (openedAt !== null) {
    windows.push({ since: openedAt, until: null, open: true,
      hours: hoursBetween(openedAt, now.toISOString()) });
  }
  const pageBeginsMidRed = settled.length > 0 && settled[0].conclusion === "failure";
  return { windows, examined: settled.length, pageBeginsMidRed };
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
    const log = rows().failedLogOfRun(repo, runId, run);
    const line = log.split("\n").find((logLine) => /\bnot ok [0-9]+ - /.test(logLine));
    return line ? line.slice(line.indexOf("not ok")).trim() : null;
  } catch (cause) {
    void cause;
    return null;
  }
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

/**
 * Silent when clean. The hourly watch prints only what needs attention, so a quiet hour costs a reader nothing and a noisy one is worth opening. Exit 1 when there is something, 0 when there is not.
 * An unreadable main says so rather than staying silent, because silence is reserved for a main that is genuinely green, and nothing else in the org is looking.
 * @param given the reading of main
 * @param given.colour main's colour, as `mainColour` read it
 */
export function watchReport({ colour }: { colour: ReturnType<typeof mainColour>; }): string[] {
  const lines = [];
  if (!colour.readable) {
    lines.push(`CANNOT ASK: main's colour is unknown -- ${colour.why}. `
      + "This watch has not reported on main; treat its silence elsewhere as unverified too.");
    return lines;
  }
  if (colour.red) {
    const bound = colour.atLeast ? "at least " : "";
    lines.push(`MAIN IS RED for ${bound}${colour.hours}h since ${bound === "" ? "" : "at least "}`
      + `${colour.since} -- ${colour.firstFailing ?? "the failing log named no assertion"}`);
  }
  return lines;
}

function parseArgs(): { weekly: boolean; } {
  refuseUnknownFlags(["--weekly"], { entry: import.meta.url, command: "node packages/agent-org/src/org-watch.ts" });
  return { weekly: process.argv.includes("--weekly") };
}

/**
 * The weekly red-hours figure, the one `main()` prints, and the only place it is built.
 *
 * An unreadable main is NOT MEASURED rather than 0, because an unreadable main is not a green one. The figure sums every red window in the page rather than reading the current streak, since a single current window reports 0 for a night with three breaks all fixed before the weekly read.
 *
 * `examined` is the settled runs the windows were read from, and the window names the page, because a sum over the newest runs is not "since the last trunk success".
 * @param colour the reading of main, from `mainColour`
 */
export function weeklyRedHoursFigure(colour: ReturnType<typeof mainColour>): ReturnType<typeof figure> {
  if (!colour.readable) {
    return figure({ value: null, examined: 0, window: `the newest ${RUNS_PAGE_SIZE} trunk runs on main`,
      note: `NOT READ: ${colour.why ?? "main's colour could not be read"}` });
  }
  const summed = redHoursFigure(colour);
  return figure({ value: summed.value, examined: colour.examined,
    window: `red windows in the newest ${RUNS_PAGE_SIZE} trunk runs on main`,
    note: `${summed.note}; raw red-hours; attendance is not measured and is no longer implied by the label (#912)` });
}

/**
 * A figure is never a bare number. `examined` is how many things the measurement actually looked at, and
 * `window` is the period it covers, both rendered on the same line as the value, every week.
 *
 * A run count with no window is not a rate, and a guard census that reports 0 having globbed nothing is
 * indistinguishable from a real zero without its examined count.
 *
 * `value === null` means the measurement could not be made -- an empty population, a failed read -- and it
 * is NOT rendered as 0, 100% or a dash. See `renderFigure`.
 * @param given the measurement's fields
 * @param given.value the measured value, or `null` when it could not be made
 * @param given.examined how many things were examined
 * @param given.window the period the value covers
 * @param given.denominator what the value is a fraction of, when it is one
 * @param given.note anything else the reader needs
 */
export function figure({ value, examined, window, denominator = "", note = "" }: { value: string | null; examined: number; window: string; denominator?: string; note?: string; }): { value: string | null; examined: number; window: string; denominator: string; note: string; } {
  return { value, examined, window, denominator, note };
}

/**
 * The sum of every red window, and how it was arrived at. A single current window is the sampling assumption one layer up: it reports 0 for a night with three breaks all fixed before the weekly read.
 *
 * The rendered text names the window count and the runs examined, because a week with few merges has few
 * conclusions to read and must say so rather than presenting a quiet sheet as a clean one.
 * A clipped window understates the figure threefold, and a denominator is not a truncation warning, so `at least` goes on the value itself, because the value is what gets quoted.
 * @param given the red windows and how they were read
 * @param given.windows the red windows, from `redWindows`
 * @param given.examined the settled runs the windows were read from
 * @param given.pageBeginsMidRed whether the page begins mid-red, so the first window's start is unknown
 */
export function redHoursFigure({ windows, examined, pageBeginsMidRed = false }: ReturnType<typeof redWindows>): { value: string; note: string; } {
  const total = Math.round(windows.reduce((sum, w) => sum + w.hours, 0) * 10) / 10;
  const stillOpen = windows.some((w) => w.open);
  return {
    value: pageBeginsMidRed ? `at least ${total}` : String(total),
    note: `${windows.length} window(s) across ${examined} settled run(s) examined`
      + (pageBeginsMidRed ? "; the page BEGINS MID-RED, so the first window's start is unknown and this is a "
        + "lower bound" : "")
      + (stillOpen ? "; THE LAST IS STILL OPEN at the read" : ""),
  };
}

/**
 * The whole table. A metric with no figure renders as NOT MEASURED rather than being omitted: a row that disappears from a table reads as a metric nobody needed.
 * @param figures the figure of each metric, by its key
 */
export function renderTable(figures: Record<string, ReturnType<typeof figure>>): string {
  const header = "| metric | baseline, 9 Sept | target | this week | window and denominator |\n|---|---|---|---|---|";
  const rows = METRICS.map((metric) => renderFigure({
    metric,
    figure: figures[metric.key] ?? figure({ value: null, examined: 0, window: "not read" }),
  }));
  return [header, ...rows].join("\n");
}

/**
 * One table row: the value beside its baseline and target, so a number that moved the wrong way is visible
 * without arithmetic. **A figure with no value says what was examined instead**, never a blank or a zero.
 * @param given the metric and its figure
 * @param given.metric the metric the row is for
 * @param given.figure the figure to print, which the body calls `measurement`
 */
export function renderFigure({ metric, figure: measurement }: { metric: typeof METRICS[number]; figure: ReturnType<typeof figure>; }): string {
  const parts = [measurement.window, measurement.denominator, measurement.note].filter(Boolean).join("; ");
  const value = measurement.value === null
    ? `NOT MEASURED -- examined ${measurement.examined}`
    : `${measurement.value} (examined ${measurement.examined})`;
  return `| ${metric.label} | ${metric.baseline} | ${metric.target} | ${value} | ${parts} |`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
