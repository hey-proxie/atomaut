/**
 * The commands that keep the store or read it as it is: duplicates, cost, `--ingest` and `--freshness`.
 */

import { homedir } from "node:os";

import { levelLine } from "../../lib/text/level-line.ts";
import { storeFreshness } from "../freshness/freshness-program/store-freshness.ts";
import { transcriptRoots } from "../freshness/freshness-program/transcript-roots.ts";
import { freshnessLine } from "../freshness/freshness-reading.ts";
import type { IngestReport } from "../ingest/store-ingest.types.ts";
import { costReport, duplicatesLine,duplicatesReport } from "../reports/trace-tables.ts";
import { duplicateIds } from "../store.ts";
import { costEvents } from "../store/report-queries.ts";
import { costBy } from "../store/spend/cost-report.ts";
import { repriceEvents } from "../store/spend/reprice.ts";
import { parseCostArguments, parseDuplicatesArguments, parseIngestArguments } from "../trace-arguments.ts";
import { ingestHome } from "./ingest-run.ts";

export function mainDuplicates() {
  const { store } = parseDuplicatesArguments(process.argv.slice(2));
  const found = duplicateIds(store);
  for (const line of duplicatesReport(found, store)) console.log(line);
  if (found.ids.size > 0) process.exitCode = 1;
}

export function mainCost() {
  const { by, since, store } = parseCostArguments(process.argv.slice(2));
  const { events, count } = costEvents(store, since);
  const lines = costReport(costBy(repriceEvents(events), by, since), { by, since, store, events: count });
  for (const line of lines) console.log(line);
}

/**
 * `--ingest`: the store's clock (agent-org#498). Ingest and save the state, print the one-line report, render nothing and call no GitHub: the reading commands decide what is shown, and the
 * publisher's pull-request and row listings are not what keeps the store fresh.
 * A duplicate id is a store that over-counts under any reader that sums its lines, so above zero the run fails, as an unreadable file does. The index records them as it reads new lines, so every run says.
 */
export async function mainIngest() {
  const { since, store: storePath } = parseIngestArguments(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../../project/project-config.ts");
  const { report, duplicates } = ingestHome({ since, storePath, rowRepo: homeProjectDeclaration().tracker[0].repo, light: true });
  for (const line of ingestSummary(report)) console.log(line);
  console.log(duplicatesLine(duplicates));
  if (ingestFailures(report).length > 0 || duplicates.ids.size > 0) process.exitCode = 1;
}

/**
 * Every file the run could not read, across the three sources it ingests: the transcripts, the `gh` call ledgers and the deferral logs each report their own `failed`, and a clock that
 * counted only the first would stay green over a ledger it was not ingesting. A file that is merely absent is not a failure (a host with no Codex, no deferral log yet).
 * @param ingested the ingest report
 */
function ingestFailures(ingested: IngestReport): string[] {
  return [...ingested.failed, ...(ingested.ghCalls?.failed ?? []), ...(ingested.deferrals?.failed ?? []), ...(ingested.outcomes?.failed ?? [])];
}

/**
 * What `--ingest` prints: one line (read, unchanged, added, failed), the failed files under it, and a cold start said as one. `added` is every kind of event the run appended.
 * @param ingested the ingest report
 */
function ingestSummary(ingested: IngestReport): string[] {
  const added = ingested.added + (ingested.ghCalls?.added ?? 0) + (ingested.deferrals?.added ?? 0);
  const failures = ingestFailures(ingested);
  const counted = `ingest: ${ingested.read} transcripts read, ${ingested.unchanged} unchanged, ${added} events added, ${failures.length} failed`
    + `${ingested.heldBack > 0 ? `, ${ingested.heldBack} messages held back (written in the last 5 minutes)` : ""}`;
  return [levelLine(counted, failures.length === 0 ? "info" : "error"),
  ...failures.map((failure) => `  failed: ${failure}`), ...(ingested.coldStart ? [`  COLD START: ${ingested.coldStart}`] : []), ...(ingested.indexRebuilt ? [`  index built from the store: ${ingested.indexRebuilt}`] : [])];
}

/** `--freshness`: the store's newest turn against the clock, read from its tail; exit 1 when it is stale, so a unit or a person can act on the code. */
export function mainFreshness() {
  const { store: storePath } = parseIngestArguments(process.argv.slice(2));
  const now = Date.now();
  const reading = storeFreshness({ storePath, now, roots: transcriptRoots(homedir()) });
  console.log(freshnessLine(reading));
  if (reading.stale) process.exitCode = 1;
}
