import { isSpent } from "./github-reads/github-budget.ts";
import { isManagerSpend, mainManagerSpend } from "./reports/manager-spend.ts";
import { recordPeak, traceMemoryFile } from "./reports/memory-share.ts";
import type { TraceJob } from "./reports/memory-share.types.ts";
import { compactStore } from "./store.ts";
import type { TraceCommand } from "./trace.types.ts";
import { mainRow } from "./trace/row-report.ts";
import { mainCost, mainDuplicates, mainFreshness,mainIngest } from "./trace/store-commands.ts";
import { mainWakeCache, mainWakeOutcomes } from "./trace/wake-commands.ts";
import { mainAggregate, mainMap } from "./trace/window-reports.ts";
import { HTML_FLAG, isAggregate, isCompactStore, isCost, isDuplicates, isFreshness, isIngest, isMap, isWakeCache, isWakeOutcomes, parseCompactStoreArguments } from "./trace-arguments.ts";

export { budgetedGh, budgetLine, githubSummary, httpStatusOf, meteredGhApi, splitHttp } from "./github-reads/github-budget.ts";
export { githubEventsOfMerged, githubEventsOfNamed } from "./github-reads/github-merged-reads.ts";
export { listMergedPulls, listOpenRows, readListings } from "./github-reads/github-merged-reads/listings.ts";
export { readMoves } from "./github-reads/github-merged-reads/row-reads.ts";
export { ingestDeferrals } from "./ingest/store-ingest/deferral-logs.ts";
export { PROMPT_LOG_FILES } from "./ingest/trace-host-files.ts";
export { parseMergePaths, readMergePaths } from "./ingest/trace-merged-paths.ts";
export { servedWakeEvents, SETTLE_AFTER_MS, settleWakeOutcomes } from "./ingest/wake-outcome-settling.ts";
export { NOT_HELD, render, waterfallsOf } from "./reports/trace-row-report.ts";
export { renderOutcomeSplit } from "./reports/trace-tables.ts";
/** `scripts/trace-store-compare/trace-store-compare.ts` loads `ingestTranscripts` from this path in each checkout it compares. */
export { ingestTranscripts } from "./trace/ingest-run.ts";
export { parseArguments } from "./trace-arguments.ts";
export { isAggregate, isMap, isWakeCache, parseAggregateArguments as parseAggregateArgs, parseMapArguments as parseMapArgs, parseWakeCacheArguments as parseWakeCacheArgs, parseWeek } from "./trace-arguments.ts";

const BYTES_PER_KB = 1024;

/** A stop of the run (the budget, the floor, a GitHub error that outlasted its tries) is a report: its message, exit 1, no stack. */
export async function mainOrReportStop() {
  try {
    await main();
    keepPeak(process.argv.slice(2));
  } catch (error) {
    reportStop(error);
  }
}

/** Keep what this process, run with `argv`, took at most, which `maxRSS` counts in kilobytes, for the next lease of its job. */
function keepPeak(argv: string[]): void {
  const job = measuredJob(argv);
  if (job !== null) recordPeak(job, process.resourceUsage().maxRSS * BYTES_PER_KB, { file: traceMemoryFile(), now: Date.now() });
}

/** The job whose peak memory a run of `argv` measures (HEY-249), or null for one that no lease is sized by. */
function measuredJob(argv: string[]): TraceJob | null {
  if (isIngest(argv)) return "ingest";
  if (isMap(argv)) return "map";
  return argv.includes(HTML_FLAG) ? "row" : null;
}

function reportStop(error: unknown) {
  if (!isSpent(error)) throw error;
  console.error((error as Error).message);
  process.exitCode = 1;
}

async function main() {
  const argv = process.argv.slice(2);
  const command = commandOf(argv);
  if (command === null) return mainRow(argv);
  return command();
}

/**
 * The command a run with these arguments is, as the function that runs it, or null for the report of one row.
 * @param argv the arguments of the command
 */
function commandOf(argv: string[]): TraceCommand | null {
  return storeCommandOf(argv) ?? reportCommandOf(argv);
}

/**
 * The command that keeps the store or reads its freshness, or null when the arguments name none.
 * @param argv the arguments of the command
 */
function storeCommandOf(argv: string[]): TraceCommand | null {
  if (isDuplicates(argv)) return mainDuplicates;
  if (isCost(argv)) return mainCost;
  if (isManagerSpend(argv)) return () => mainManagerSpend(argv);
  if (isCompactStore(argv)) return () => { const lines = compactStore(parseCompactStoreArguments(argv)); for (const line of lines) console.log(line); };
  if (isIngest(argv)) return mainIngest;
  if (isFreshness(argv)) return mainFreshness;
  return null;
}

/**
 * The command that reports on the store over a window, or null when the arguments name none.
 * @param argv the arguments of the command
 */
function reportCommandOf(argv: string[]): TraceCommand | null {
  if (isAggregate(argv)) return mainAggregate;
  if (isWakeCache(argv)) return mainWakeCache;
  if (isWakeOutcomes(argv)) return mainWakeOutcomes;
  if (isMap(argv)) return mainMap;
  return null;
}
