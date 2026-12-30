// @ts-check
/**
 * One script serves both cadences: the weekly table and the hourly watch ask the same four questions of the same API, and a second script would copy those queries.
 */
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import type { BoardDeadlineClock, EngineerLoad, MainColourReading, PassRate, PassRateRun, Utilisation, WatchArguments, WatchReading } from "./org-watch.types.ts";
import { mainColour } from "./org-watch/main-colour-reading.ts";
import { renderTable, weeklyRedHoursFigure } from "./org-watch/weekly-table.ts";
import { homeProjectDeclaration } from "./project/project-config.ts";

export { firstFailingAssertion, mainColour, redWindows, RUNS_PAGE_SIZE, runsHaveStopped } from "./org-watch/main-colour-reading.ts";

/** Exit codes are the contract: 0 nothing needs attention, 1 something does, 2 could not ask. */
export const EXIT = { QUIET: 0, ATTENTION: 1, CANNOT_ASK: 2 };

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
export function passRate(runs: PassRateRun[]): PassRate {
  const cancelled = runs.filter((r) => r.conclusion === "cancelled").length;
  const counted = runs.filter((r) => r.conclusion === "success" || r.conclusion === "failure");
  const note = `cancelled excluded (${cancelled} of ${runs.length})`;
  if (counted.length === 0) {
    return { value: null, examined: runs.length, denominator: "0 runs that either passed or failed", note };
  }
  return passRateOf({ runs, counted, note });
}

function passRateOf({ runs, counted, note }: { runs: Parameters<typeof passRate>[0]; counted: Parameters<typeof passRate>[0]; note: string; }): ReturnType<typeof passRate> {
  const successes = counted.filter((r) => r.conclusion === "success").length;
  return {
    value: `${Math.round((successes / counted.length) * 100)}%`,
    examined: runs.length,
    denominator: `${successes}/${counted.length} runs`,
    note,
  };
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
export function utilisation(engineers: EngineerLoad[]): Utilisation {
  return {
    idle: engineers.filter((engineer) => engineer.openPrs === 0 && engineer.readyRows > 0).map((engineer) => engineer.session),
    starved: engineers.filter((engineer) => engineer.openPrs === 0 && engineer.readyRows === 0).map((engineer) => engineer.session),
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
export function boardDeadline({ londonHour, londonMinute, written }: BoardDeadlineClock): string | null {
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
export function main() {
  const { weekly } = parseArguments();
  const repository = process.env.GITHUB_REPOSITORY ?? homeProjectDeclaration().repo;
  const colour = mainColour({ repo: repository });
  if (weekly) printWeeklyTable(colour);
  else printWatchReport(colour);
}

function printWeeklyTable(colour: MainColourReading): void {
  process.stdout.write(`${renderTable({
    redHours: weeklyRedHoursFigure(colour),
  })}\n`);
  process.exitCode = EXIT.QUIET;
}

function printWatchReport(colour: MainColourReading): void {
  const lines = watchReport({ colour });
  if (lines.length === 0) {
    process.exitCode = EXIT.QUIET;
    return;
  }
  process.stdout.write(`${lines.join("\n")}\n`);
  process.exitCode = colour.readable ? EXIT.ATTENTION : EXIT.CANNOT_ASK;
}

/**
 * Silent when clean. The hourly watch prints only what needs attention, so a quiet hour costs a reader nothing and a noisy one is worth opening. Exit 1 when there is something, 0 when there is not.
 * An unreadable main says so rather than staying silent, because silence is reserved for a main that is genuinely green, and nothing else in the org is looking.
 * @param given the reading of main
 * @param given.colour main's colour, as `mainColour` read it
 */
export function watchReport({ colour }: WatchReading): string[] {
  if (!colour.readable) return [cannotAskLine(colour.why)];
  return colour.red ? [redLine(colour)] : [];
}

function cannotAskLine(why: string | null): string {
  return `CANNOT ASK: main's colour is unknown -- ${why}. `
    + "This watch has not reported on main; treat its silence elsewhere as unverified too.";
}

function redLine(colour: MainColourReading): string {
  const bound = colour.atLeast ? "at least " : "";
  return `MAIN IS RED for ${bound}${colour.hours}h since ${bound === "" ? "" : "at least "}`
    + `${colour.since} -- ${colour.firstFailing ?? "the failing log named no assertion"}`;
}

function parseArguments(): WatchArguments {
  refuseUnknownFlags(["--weekly"], { entry: new URL("commands/org-watch-cli.ts", import.meta.url).href, command: "node packages/agent-org/src/commands/org-watch-cli.ts" });
  return { weekly: process.argv.includes("--weekly") };
}
