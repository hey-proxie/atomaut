/**
 * One run's ingest of the transcripts, the `gh` ledgers and the logs into the store, and the ingest of a host's home.
 */

import { existsSync, readFileSync,statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { stateEntryPath } from "../../host/host-config.ts";
import { DEFERRAL_LOG_FILE } from "../../queue/deferral-log.ts";
import { parseLedger } from "../../readings/wakes-per-row.ts";
import { loadState, saveState,stateFileFor } from "../ingest/ingest-state.ts";
import { ingest } from "../ingest/store-ingest.ts";
import { ingestDeferrals } from "../ingest/store-ingest/deferral-logs.ts";
import { ghLedgerFiles, promptLogFiles } from "../ingest/trace-host-files.ts";
import { settleWakeOutcomes } from "../ingest/wake-outcome-settling.ts";
import { ingestGhCalls } from "../shell-commands/gh-calls.ts";
import { openTraceIndex } from "../store.ts";
import { MS_PER_HOUR } from "../trace-time.ts";
import type { HomeIngestRead,IngestBound, IngestTranscriptsRun, LedgerReadRun } from "./ingest-run.types.ts";

/** How often the clock's run settles wake outcomes (A11-514): hourly, not on every five-minute run. */
export const SETTLE_EVERY_MS = MS_PER_HOUR;

/**
 * THE INGEST OF A HOST'S HOME as `--ingest` runs it: the transcripts of Claude Code and Codex, the wake ledger, the `gh` call ledgers and the deferral log, with the same roots and ledgers
 * `trace -- <row>` and `--aggregate` name, so the store a clock-driven `--ingest` fills is the store a reading command would have filled. It reaches no GitHub.
 * @param ingest the window and store of one ingest
 * @param ingest.since the earliest modification time read
 * @param ingest.storePath the path of the store
 * @param ingest.rowRepo the repository of the rows, as owner/name
 * @param ingest.light whether this is a light run
 */
export function ingestHome({ since, storePath, rowRepo, light = false }: HomeIngestRead) {
  const home = homedir();
  const cache = stateEntryPath("", { home });
  const ledger = parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8"));
  return ingestTranscripts({
    root: join(home, ".claude", "projects"), codexRoot: join(home, ".codex", "sessions"), since, ledger, rowRepo, storePath,
    ghLedgers: ghLedgerFiles(home), deferralLogs: [join(cache, DEFERRAL_LOG_FILE)], promptLogs: promptLogFiles(cache), servedLogs: [join(cache, "served-by-run")], now: Date.now(), light,
  });
}

/**
 * One run's ingest half: load the state, ingest the transcripts, then the `gh` call ledgers (whose calls are keyed to the turns just written) and the deferral logs, and save the state once the events are
 * in. The state is saved even when a file failed, because the files that did not fail were read. The ingest goes through the store's index and holds none of its events: a report asks the index for what it prints.
 * @param run the roots, ledgers, window and store path of one run
 * @param run.root the transcripts' root directory
 * @param run.codexRoot the Codex sessions' root directory, or null for none
 * @param run.since the earliest modification time read
 * @param run.ledger the entries of the wake ledger
 * @param run.rowRepo the repository of the rows, as owner/name
 * @param run.storePath the path of the store
 * @param run.ghLedgers the gh call ledger files
 * @param run.deferralLogs the deferral log files
 * @param run.promptLogs the prompt:session log files
 * @param run.servedLogs the served-by-run files
 * @param run.now the time of the run
 * @param run.light whether this is the clock's run, which settles wake outcomes only hourly
 */
export function ingestTranscripts({ root, codexRoot, since, ledger, rowRepo, storePath, ghLedgers = [], deferralLogs = [], promptLogs = [], servedLogs = [], now = Date.now(), light = false }: IngestTranscriptsRun) {
  return ingestThroughIndex({ root, codexRoot, since, ledger, rowRepo, storePath, ghLedgers, deferralLogs, promptLogs, servedLogs, now, light });
}

/** The run of `asked` with the store's index open over it, and the duplicates the index holds after it. */
function ingestThroughIndex(asked: Omit<IngestBound, "index">) {
  using index = openTraceIndex(asked.storePath);
  return { report: ingestRun({ ...asked, index }), duplicates: index.duplicates() };
}

/**
 * A run of the clock (`--ingest`) settles wake outcomes when an hour has passed since the last did; every other caller always does.
 * @param bound the roots, ledgers, window and store of the run
 */
function ingestRun(bound: IngestBound) {
  const statePath = stateFileFor(bound.storePath);
  const { state, coldStart } = loadState({ statePath, storePath: bound.storePath, now: bound.now, since: bound.since });
  const isHourly = bound.now - (state.lastRekeyAt ?? 0) >= SETTLE_EVERY_MS;
  const lightRun = bound.light && !isHourly;
  const { state: afterTranscripts, ...report } = ingest({ root: bound.root, codexRoot: bound.codexRoot, since: bound.since, ledger: bound.ledger, rowRepo: bound.rowRepo, index: bound.index, state, coldStart, now: bound.now });
  const { calls, deferrals, outcomes } = ledgerReports({ bound, hourly: isHourly, afterTranscripts, lightRun });
  saveState(statePath, { ...(deferrals?.state ?? calls?.state ?? afterTranscripts), storeBytes: existsSync(bound.storePath) ? statSync(bound.storePath).size : 0 });
  const rebuilt = bound.index.rebuilt();
  return { ...report, hourly: isHourly, light: lightRun, ...(rebuilt && { indexRebuilt: rebuilt }), ...(calls && { ghCalls: calls.report }), ...(deferrals && { deferrals: deferrals.report }), ...(outcomes && { outcomes }) };
}

/**
 * Outcomes are settled after the ledgers, because a wake's outcome is read from the calls just keyed.
 * @param ledgers the run's bound, whether the hour has passed, the state after the transcripts, and the light flag
 * @param ledgers.bound the bound of the run
 * @param ledgers.hourly whether an hour has passed since outcomes were last settled
 * @param ledgers.afterTranscripts the state after the transcripts were read
 * @param ledgers.lightRun whether this is a light run
 */
function ledgerReports({ bound, hourly, afterTranscripts, lightRun }: LedgerReadRun) {
  const calls = bound.ghLedgers.length > 0 ? ingestGhCalls({ ledgers: bound.ghLedgers, index: bound.index, state: hourly ? { ...afterTranscripts, lastRekeyAt: bound.now } : afterTranscripts, now: bound.now }) : null;
  const deferrals = bound.deferralLogs.length > 0 ? ingestDeferrals({ logs: bound.deferralLogs, rowRepo: bound.rowRepo, index: bound.index, state: calls?.state ?? afterTranscripts, now: bound.now }) : null;
  const outcomes = bound.ghLedgers.length > 0 || bound.servedLogs.length > 0 ? settleWakeOutcomes({ index: bound.index, ghLedgers: bound.ghLedgers, promptLogs: bound.promptLogs, servedLogs: bound.servedLogs, now: bound.now, light: lightRun }) : null;
  return { calls, deferrals, outcomes };
}
