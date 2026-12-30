/**
 * What the reports over a window read: the ingest, then what GitHub saw of the merged rows.
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { stateEntryPath } from "../../host/host-config.ts";
import { DEFERRAL_LOG_FILE } from "../../queue/deferral-log.ts";
import { parseLedger } from "../../readings/wakes-per-row.ts";
import { budgetLine } from "../github-reads/github-budget.ts";
import { ghLedgerFiles, promptLogFiles } from "../ingest/trace-host-files.ts";
import { readSourcesStore } from "../reports/report-reading.ts";
import { ingestTranscripts } from "./ingest-run.ts";
import type { ReportSourcesRead, WindowIngestRead } from "./report-sources.types.ts";

/**
 * What both reports read: the transcripts, the wake ledger and the `gh` call ledgers ingested into the store, the merged pull requests and open rows listed, and what GitHub saw of the merged rows
 * read into the store, within the call budget. `log` receives the budget line before anything is read.
 * The events the report prints from are what `select` asks the index for, once everything is in the store.
 * The package moves are read before the long reading that can spend the budget, one counted call each. The named subjects are read after the merged reading is in the store, so a subject it read is not read twice. The rows' trackers are read last, one call each, so the events above do not lose the budget to them. Validators are saved after the events are in the store, since a validator is kept only for a reading the store already holds.
 * @param sources what is read: the window, the store, the call budget, the log and the events wanted
 * @param sources.since the earliest time read
 * @param sources.storePath the path of the store
 * @param sources.budget the most gh api calls the run may make
 * @param sources.log where the budget line goes
 * @param sources.select the events the report prints from
 */
export async function readSources({ since, storePath, budget, log, select }: ReportSourcesRead) {
  log(budgetLine({ budget }));
  const { homeProjectDeclaration } = await import("../../project/project-config.ts");
  const declaration = homeProjectDeclaration();
  const rowRepository = declaration.tracker[0].repo;
  const cache = stateEntryPath("");
  const now = Date.now();
  const { ledger, ingested } = ingestedOf({ since, storePath, rowRepo: rowRepository, cache, now });
  const { github, events } = readSourcesStore({ storePath, select, declaration, rowRepo: rowRepository, since, now, budget });
  return { rowRepo: rowRepository, cache, now, ledger, events, ingested, pulls: github.pulls, openRows: github.openRows, unreadRows: github.unreadRows, github: github.summary, moves: github.moves, trackerOf: github.trackerOf };
}

/**
 * The transcripts, the wake ledger and the gh ledgers ingested into the store, and the ingest report.
 * @param ingest the window, the store path, the repository of the rows, the cache directory, and the time
 * @param ingest.since the earliest time read
 * @param ingest.storePath the path of the store
 * @param ingest.rowRepo the repository of the rows, as owner/name
 * @param ingest.cache the directory of the wake ledger
 * @param ingest.now the time of the run
 */
function ingestedOf({ since, storePath, rowRepo, cache, now }: WindowIngestRead) {
  const ledger = parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8"));
  const { report: ingested } = ingestTranscripts({ root: join(homedir(), ".claude", "projects"), codexRoot: join(homedir(), ".codex", "sessions"), since, ledger, rowRepo, storePath, ghLedgers: ghLedgerFiles(), deferralLogs: [join(cache, DEFERRAL_LOG_FILE)], promptLogs: promptLogFiles(cache), now });
  return { ledger, ingested };
}
