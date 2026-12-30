/**
 * agent-org#724 (item 4 of a11ign/a11ign#4875): WHERE ENGINEER STARTS WENT BY ROUTE, AND A GUARD ON EACH LOWER TIER'S FIRST-PASS MERGE AGAINST SONNET/HIGH'S. #4875 made routing decide on the provider's
 * probabilities, so Haiku/high and Sonnet/medium now take many more starts; this is the instrument that says whether that was worth it.
 */
import { dirname, join } from "node:path";

import { parseWindow } from "../decisions/provider-confidence-program/window.ts";
import { FAILURE_LEDGER_FILE, recordFailures } from "../failures/failure-ledger.ts";
import type { RecordResult } from "../failures/failure-ledger.types.ts";
import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import type { ExitInput, PostOfDayInput, ReadingInput, RecordFailuresInput, ResultsOrUnread } from "./route-guard.types.ts";
import { cannot,EXIT } from "./route-guard-program/cannot-read.ts";
import { firstPassByRoute, guardEvents, guardVerdicts } from "./route-guard-program/first-pass-guard.ts";
import { hostFacts, readLog, readResults } from "./route-guard-program/host-reads.ts";
import { postRouteGuard } from "./route-guard-program/post.ts";
import { deliveryFromHost } from "./route-guard-program/post-delivery.ts";
import { formatRouteGuard, renderRouteGuardPost } from "./route-guard-program/reading-text.ts";
import { providerRoutedRows, routeShares } from "./route-guard-program/route-starts.ts";

/** The trailing window of a reading: a week, because a lower tier rarely has 8 merged rows in a day. `--since` sets another. */
export const DEFAULT_WINDOW_MS = 7 * 86_400_000;

/**
 * `node src/routes/route-guard.ts [--log=<decisions>] [--store=<events.ndjson>] [--since=7d] [--record] [--post]` prints both readings. `--record` files the guard's incidents beside the decision log;
 * `--post` posts the day's announcement. Everything the host knows is imported when it is needed, so the readings above and their test refuse on no machine for want of `ATOMAUT_HOST`.
 */
export async function main(): Promise<void> {
  refuseUnknownFlags(["--log=", "--store=", "--since=", "--record", "--post"], { entry: new URL("route-guard.ts", import.meta.url).href, command: "node src/routes/route-guard.ts" });
  const windowMs = windowFromFlag();
  const now = Date.now();
  const host = await hostFacts();
  const logPath = flagValue(process.argv, "log") ?? await host.logPath();
  const { reading, verdicts, unread } = await readingOf({ logPath, window: { now, windowMs } });
  process.stdout.write(`${formatRouteGuard(reading)}\n`);
  const exit = await exitCodeOf({ providerDeclared: host.providerDeclared, logPath, reading, verdicts, unread, now });
  process.exit(exit);
}

function windowFromFlag(): number {
  const since = flagValue(process.argv, "since");
  const windowMs = since === undefined ? DEFAULT_WINDOW_MS : parseWindow(since);
  if (windowMs === undefined) cannot(`--since takes a number and m, h or d (30m, 24h, 7d), not ${JSON.stringify(since)}.`);
  return windowMs;
}

async function readingOf({ logPath, window }: ReadingInput) {
  const lines = readLog(logPath);
  const { MIN_RATE_ROWS } = await import("../trace/reports/haiku-tier-report-program/summary.ts");
  const routed = providerRoutedRows(lines, window);
  const { results, unread } = await resultsOrUnread(routed, flagValue(process.argv, "store"));
  const tiers = firstPassByRoute(routed, results ?? new Map(), MIN_RATE_ROWS);
  const verdicts = guardVerdicts(tiers, MIN_RATE_ROWS);
  const reading = { shares: routeShares(lines, window), tiers, verdicts, minRows: MIN_RATE_ROWS, unread };
  return { reading, verdicts, unread };
}

/**
 * The exit code of the run, once the reading is written. A first-pass read that failed is not a clean run: a scheduled `--record` must not look as though the guard looked.
 * `providerDeclared` is whether the host declares a provider, `logPath` the decision log, `reading` what was written, `verdicts` the guard's verdicts, `unread` why the first-pass read failed (absent when it did not), and `now` the instant.
 */
async function exitCodeOf({ providerDeclared, logPath, reading, verdicts, unread, now }: ExitInput): Promise<number> {
  let exit = unread === undefined ? EXIT.OK : EXIT.CANNOT;
  if (unread === undefined && process.argv.includes("--record") && recordFailuresOfDay({ logPath, verdicts, now }) === EXIT.NOT_SENT) exit = EXIT.NOT_SENT;
  if (providerDeclared && process.argv.includes("--post") && await hasPostFailed({ reading, now })) exit = EXIT.NOT_SENT;
  return exit;
}

async function resultsOrUnread(routed: ReturnType<typeof providerRoutedRows>, storePath: string | undefined): Promise<ResultsOrUnread> {
  try {
    return { results: await readResults(routed, storePath), unread: undefined };
  } catch (error) {
    return { results: undefined, unread: `the closed rows or the trace store could not be read (${(error as Error)?.message?.split("\n", 1)[0] ?? "unknown error"}), so no first-pass figure is shown and the guard did not look` };
  }
}

function recordFailuresOfDay({ logPath, verdicts, now }: RecordFailuresInput): number {
  const filed: RecordResult = recordFailures({ logPath: join(dirname(logPath), FAILURE_LEDGER_FILE), events: guardEvents(verdicts), now });
  process.stdout.write(`incidents: ${filed.appended} filed, ${filed.skipped} already filed${filed.refused === null ? "" : `, REFUSED: ${filed.refused}`}\n`);
  return filed.refused === null ? EXIT.OK : EXIT.NOT_SENT;
}

async function hasPostFailed({ reading, now }: PostOfDayInput): Promise<boolean> {
  const result = await postRouteGuard({ text: renderRouteGuardPost(reading), providerDeclared: true, delivery: await deliveryFromHost(now), now });
  process.stdout.write(result.posted ? `posted: ${result.destination} ${result.ref}\n` : `not posted: ${result.why}${"detail" in result && result.detail !== undefined ? ` (${result.detail})` : ""}\n`);
  return !result.posted && result.why !== "already-posted";
}
