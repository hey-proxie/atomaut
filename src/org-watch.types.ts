import type { mainColour } from "./org-watch/main-colour-reading.ts";

/** One row of the weekly table: what is measured, its 9 September baseline, its target, and which direction is the improvement. */
export type MetricRow = { key: string; label: string; baseline: string; target: string; better: "up" | "down"; };

/** A `ci` run as the pass rate reads it: only its conclusion matters, and it is `null` while the run is still going. */
export type PassRateRun = { conclusion: string | null; };

/** The pass rate over a population of runs, with the population's size and the arithmetic behind the value. */
export type PassRate = { value: string | null; examined: number; denominator: string; note: string; };

/** One check on an open pull request, as the queue read reports it. */
export type QueueCheck = { name: string; conclusion: string | null; status: string; };

/** One open pull request with its checks, as the queue read hands them over. */
export type QueuePr = { number: number; checks: QueueCheck[]; };

/** A pull request that carries at least one failing check, with the names of those checks. */
export type QueueFailing = { number: number; jobs: string[]; };

/** The queue aggregated by conclusion: whether the read was refused, the counts, the failing pull requests and how many were examined. */
export type QueueReport = {
  refused: boolean;
  counts: Record<string, number>;
  failing: QueueFailing[];
  examined: number | null;
  why?: string;
};

/** A check as the counters see it, with its name when the source gives one. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's statusCheckRollup entries: a check run's conclusion is null while it runs, and a commit status (StatusContext) has no conclusion or status key at all
export type NamedCheck = { name?: string; conclusion?: string | null; status?: string | null; };

/** The fields that decide one check's outcome: its conclusion when there is one, otherwise its status. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's statusCheckRollup entries: a check run's conclusion is null while it runs, and a commit status (StatusContext) has no conclusion or status key at all
export type CheckOutcomeFields = { conclusion?: string | null; status?: string | null; };

/** One engineer's open pull requests and ready rows in their lane. */
export type EngineerLoad = { session: string; openPrs: number; readyRows: number; };

/** The utilisation read: who is idle while work waits, who is starved because their lane is empty, and how many were examined. */
export type Utilisation = { idle: string[]; starved: string[]; examined: number; };

/** The London wall-clock time at which the board summary is checked, and whether the summary has been written. */
export type BoardDeadlineClock = { londonHour: number; londonMinute: number; written: boolean; };

/** The reading of `main` that the watch reports on. */
export type MainColourReading = ReturnType<typeof mainColour>;

/** The arguments the watch accepts: whether it prints the weekly table instead of the hourly report. */
export type WatchArguments = { weekly: boolean; };

/** A measured figure for the table: the value, the number examined, the period covered, and what it is a fraction of. */
export type Figure = { value: string | null; examined: number; window: string; denominator: string; note: string; };

/** The fields a caller gives to build a figure; the denominator and the note default to empty. */
export type FigureFields = { value: string | null; examined: number; window: string; denominator?: string; note?: string; };

/** The red hours over the page, as a value and the note that says how it was read. */
export type RedHoursFigure = { value: string; note: string; };

/** The reading of `main` that the watch report is built from. */
export type WatchReading = { colour: MainColourReading };
