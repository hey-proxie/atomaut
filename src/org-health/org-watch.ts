// @ts-check
/**
 * One script serves both cadences: the weekly table and the hourly watch ask the same question of the same API, and a second script would copy that query.
 */
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { mainColour } from "../org-watch/main-colour-reading.ts";
import { renderTable, weeklyRedHoursFigure } from "../org-watch/weekly-table.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import type { MainColourReading, WatchArguments, WatchReading } from "./org-watch.types.ts";

export { firstFailingAssertion, mainColour, redWindows, RUNS_PAGE_SIZE, runsHaveStopped } from "../org-watch/main-colour-reading.ts";

/** Exit codes are the contract: 0 nothing needs attention, 1 something does, 2 could not ask. */
export const EXIT = { QUIET: 0, ATTENTION: 1, CANNOT_ASK: 2 };

/**
 * Runs the watch, or prints the weekly table with `--weekly`.
 *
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
  refuseUnknownFlags(["--weekly"], { entry: new URL("../commands/org-watch-cli.ts", import.meta.url).href, command: "node packages/agent-org/src/commands/org-watch-cli.ts" });
  return { weekly: process.argv.includes("--weekly") };
}
