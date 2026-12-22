/**
 * Split out of `src/org-watch.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: METRICS, RUNS_PAGE_SIZE, STOPPED_AFTER_LAG_HOURS, outcomeOf, passRate, redStreak, runsHaveStopped, splitByCompletion, utilisation. The reasoning each declaration carries moved with it.
 */
// @ts-check

// #1154: how far main's tip may lead the newest run before the run list is treated as STOPPED rather than
// quiet.
//
// **THE NUMBER IS BOUNDED BY THE FIELD, NOT TUNED AGAINST A QUEUE.** My first reason here was a
// cost-asymmetry argument, which is true and leaves the two looking arbitrary. worker-capture's reading is
// better and it is about `created_at`: GitHub stamps it when the run is REGISTERED, not when it finishes or
// starts, so a backed-up runner pool cannot inflate this lag. Measured over the five most recent `trunk`
// runs on main, `created_at` minus the commit's own committer date:
//
//   9941bef4  3s     464c22e1  3s     88920fe8  3s     51c125b7  3s     2f6b21cf  3s
//
// So a lag above two hours does not mean a slow queue -- it means **no run was CREATED while main moved**,
// which is the defect itself. Two hours is three orders of magnitude of headroom over the observed 3s and
// could come down a long way; there is no reason to, because nothing legitimate accumulates in the window.
//
// (Stated exactly: all five runs show `created_at === run_started_at`, so no queueing OCCURRED in the
// sample. What rules queueing out is that they are separate fields with separate meanings, not that these
// five agree. A queued run would move `run_started_at` and leave `created_at` where it is.)
//
// **THE ONE LEGITIMATE FOREVER-LAG, and it is not this workflow.** A workflow with a `paths:` or branch
// filter can sit un-run across many pushes by design, and this metric would call it stopped. `trunk` runs
// on every push to main, unfiltered, which is what makes the comparison sound here. A filtered workflow
// needs a different question, not a bigger number.
const STOPPED_AFTER_LAG_HOURS = 2;

/**
 * THE TABLE'S ROWS, DECLARED ONCE -- the baseline, the target, and which direction is better.
 *
 * Two of these baselines are not the CI Reset plan's, and the row states why rather than inheriting them:
 * **207, not 206** (one guard landed after the plan was written) and **10 workflows, not 8** (`ceo` ruled on
 * #901 that `board-report.yml` and `board-summary-check.yml` stay, gated on London's clock). A target
 * inherited from a table rather than from the decisions that followed it is unreachable by construction.
 *
 * `better: "down"` means a smaller number is the improvement. It is declared rather than inferred from
 * whether baseline exceeds target, because the two coincide today and would stop coinciding the moment a
 * metric passed its target -- at which point an inferred direction silently inverts.
 * @type {{ key: string, label: string, baseline: string, target: string, better: "up" | "down" }[]}
 */
export const METRICS: { key: string; label: string; baseline: string; target: string; better: "up" | "down"; }[] = [
  { key: "runsPerMerge", label: "workflow runs per merge", baseline: "17.2", target: "<= 3", better: "down" },
  { key: "passRate", label: "`ci` pass rate on pull requests, cancelled excluded", baseline: "72%", target: ">= 80%", better: "up" },
  { key: "nonProductRed", label: "red PRs whose failing job is NOT a product test", baseline: "2 in 3", target: "0", better: "down" },
  { key: "wallTime", label: "`ci` wall time on a pull request", baseline: "~2 min", target: "<= 5 min", better: "down" },
  { key: "repoReadingTests", label: "test files that read the repo rather than the product", baseline: "207", target: "<= 20", better: "down" },
  // #909 (2026-09-12): the end state is 13, not the plan's 10 -- ceo ruled the two board workflows stay (#901) and
  // auto-arm.yml stays (drafts cannot be armed; it hosts the update-branch train), measured on the tree.
  { key: "workflows", label: "workflows", baseline: "19", target: "13", better: "down" },
  // #912: THE WORD `unattended` IS GONE FROM THE LABEL, and the baseline is not. worker-capture's finding:
  // the value is raw red-hours from `mainColour`, which reads `trunk` (trunk.yml) conclusions and knows nothing
  // about who was looking -- and the separating case is 2026-09-12's own incident, where 03:52Z-04:15Z had
  // nobody knowing and the minutes after had two sessions on it. **`redHours` scores those identically.**
  // A metric that cannot tell them apart must not carry the word in its name; the note beneath it was
  // honest and the note is not the label, and the label is the half that travels. 27.8 stays as the
  // baseline because it is the same measurement. Measuring attendance for real is a row, not a line.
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
 * @returns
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
 * One check's outcome, normalised -- because THE SAME QUESTION HAS THREE SPELLINGS ACROSS `gh`'s OWN
 * SOURCES, measured 2026-09-12 against this repository:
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
 * @returns
 */
export function outcomeOf({ conclusion, status }: { conclusion?: string | null; status?: string | null; }): string {
  const present = (value: string | null | undefined) =>
    (typeof value === "string" && value.trim() !== "" ? value.trim().toLowerCase() : null);
  return present(conclusion) ?? present(status) ?? "unknown";
}

/**
 * READ 3 -- UTILISATION. **An engineer with no open PR and no ready row in their lane is a finding**, and
 * the row it produces is a re-ordering rather than a message: telling somebody they are idle when their
 * lane is empty is a report about the board, not about them.
 *
 * The two states are deliberately distinguished. `idle` means there IS work and they are not on it;
 * `starved` means there is not, which is the board's problem.
 * @returns
 */
export function utilisation(engineers: { session: string; openPrs: number; readyRows: number; }[]): { idle: string[]; starved: string[]; examined: number; } {
  return {
    idle: engineers.filter((e) => e.openPrs === 0 && e.readyRows > 0).map((e) => e.session),
    starved: engineers.filter((e) => e.openPrs === 0 && e.readyRows === 0).map((e) => e.session),
    examined: engineers.length,
  };
}

/**
 * HOW STALE IS THIS RUN LIST, measured against a source the workflow cannot freeze -- `null` when unknown.
 *
 * #1154. The comparison is main's own TIP COMMIT, not a clock. A threshold on age alone cries wolf on a
 * genuinely quiet weekend, because `trunk` runs on merges and a repo with no merges truthfully has no new
 * runs. Main's tip moving without the workflow running is a different statement and it is the true one:
 * **this workflow is not seeing main any more.** It is silent in a quiet period by construction, and it
 * does not need to know that a rename ever happened -- which is the property both fixes before it lacked.
 *
 * The two facts come from different GitHub subsystems (git data and Actions), so the frozen-entity failure
 * cannot produce both halves. A shared source would only prove the source agrees with itself.
 *
 * @returns `null` when main's tip could not be read -- unknown is not "fine"
 */
export function runsHaveStopped({ newestRunAt, mainTipAt, lagHours = STOPPED_AFTER_LAG_HOURS }: { newestRunAt: string; mainTipAt: string | null; lagHours?: number; }): boolean | null {
  if (!mainTipAt) return null;
  const lag = (Date.parse(mainTipAt) - Date.parse(newestRunAt)) / 3_600_000;
  return Number.isFinite(lag) ? lag > lagHours : null;
}

/**
 * THE RUNS THAT HAVE FINISHED, AND A COUNT OF THOSE THAT HAVE NOT.
 *
 * #1263. `mainColour` used to read `newestFirst[0].conclusion !== "failure"` over the unfiltered list.
 * An in-flight run's conclusion is `null`, which is not `"failure"` -- so ANY run newer than the last
 * completed one masked a red main. Driven on that function, same red trunk, one ghost run (#1253) added:
 *
 *   red trunk, no ghost                readable=true  red=true
 *   SAME red trunk + one GHOST newer   readable=true  red=false
 *
 * An ordinary in-flight run masks it too and self-corrects within minutes. A GHOST never completes
 * (`queued` AND zero jobs AND `updated_at == created_at`; the two on #1253 were still stuck 90
 * minutes after creation, read at 10:49:54Z against a 09:19:57Z creation), so the masking never lifts.
 * AND A GHOST OUTLIVES ITS BRANCH: `agent/verdict-parser-1245` merged and was deleted at 10:26Z, and
 * both were still `queued` against a ref that no longer exists -- so "the branch is gone, its runs
 * are settled" is wrong about them, and no cleanup anyone performs will clear one. This is the fourth member of the family this file already
 * guards -- a 502, an empty list, a stopped list -- each of which must never return what green returns.
 *
 * `inFlight` is reported ALONGSIDE the colour rather than replacing it. Deciding "cannot say" whenever
 * anything is running would silence the clock most of the day, since CI runs constantly: the newest
 * COMPLETED run is a real answer about main, and the in-flight one is a real fact about what is not in
 * it yet. Only when NOTHING has completed is there no answer to give.
 *
 * COMPLETION IS `conclusion != null`, NOT `status === "completed"`. GitHub gives a finished run a
 * conclusion (`cancelled` and `skipped` included) and an unfinished one `null`, so the conclusion alone
 * answers it; requiring `status` as well adds no discrimination and rejects a caller passing only the
 * field this function reads.
 */
export function splitByCompletion(runs: { conclusion: string | null; created_at: string; databaseId?: number; id?: number; }[]) {
  const completed = runs.filter((r) => r.conclusion !== null && r.conclusion !== undefined);
  return { completed, inFlight: runs.length - completed.length };
}

/**
 * THE RED STREAK: the FIRST failure after the last success, and how long ago it began.
 *
 * Not the newest failure, which understates every streak longer than one run -- #928 was 8 runs over
 * 27.8 hours and the newest-failure reading would have said 0. `atLeast` is true when NO success appears
 * in the page at all, so the oldest run here is a PAGE BOUNDARY rather than the start of the streak and
 * the figure is a LOWER BOUND; carrying that to the caller is what stops a bound being printed as an
 * exact number. worker-capture's finding; the fixture reached everything except that branch.
 *
 * #1263: THE CALLER PASSES **COMPLETED** RUNS ONLY, and that is load-bearing rather than tidy. An
 * in-flight run has no conclusion, so `findIndex(conclusion === "success")` steps straight past it and
 * `slice(0, lastSuccess)` puts it INSIDE the streak -- with an unfinished run between the last success
 * and the newest failure, `oldest` IS that run, so the streak is reported as starting early and
 * `firstFailing` goes looking for the failing assertion of a run that never ran.
 */
export function redStreak(completed: { conclusion: string | null; created_at: string; databaseId?: number; id?: number; }[], now: Date) {
  const lastSuccess = completed.findIndex((r) => r.conclusion === "success");
  const atLeast = lastSuccess === -1;
  const streak = atLeast ? completed : completed.slice(0, lastSuccess);
  const oldest = streak[streak.length - 1];
  return { oldest, atLeast, hours: (now.getTime() - Date.parse(oldest.created_at)) / 3_600_000 };
}
