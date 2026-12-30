/**
 * `--wake-cache` and `--wake-outcomes`: the reports over the wakes of a window, which make no `gh` call.
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { stateEntryPath } from "../../host/host-config.ts";
import { parseLedger } from "../../readings/wakes-per-row.ts";
import { SETTLE_AFTER_MS } from "../ingest/wake-outcome-settling.ts";
import { ingestLines } from "../reports/trace-row-report/ingest-lines.ts";
import { renderOutcomeSplit } from "../reports/trace-tables.ts";
import { wakeCache } from "../reports/wake-cache.ts";
import { renderWakeCache } from "../reports/wake-cache/render.ts";
import { openTraceIndex, outcomeSplit } from "../store.ts";
import { wakeCacheEvents, wakeOutcomeEvents } from "../store/report-queries.ts";
import { repriceEvents } from "../store/spend/reprice.ts";
import { parseWakeCacheArguments, parseWakeOutcomesArguments } from "../trace-arguments.ts";
import { MS_PER_HOUR } from "../trace-time.ts";
import { ingestHome,ingestTranscripts } from "./ingest-run.ts";

/** The first turn after each wake needs the transcripts and the wake ledger and nothing from GitHub, so it makes no `gh` call. */
export async function mainWakeCache() {
  const { since, until, store: storePath, json } = parseWakeCacheArguments(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../../project/project-config.ts");
  const rowRepository = homeProjectDeclaration().tracker[0].repo;
  const now = Date.now();
  const ledger = parseLedger(readFileSync(stateEntryPath("wake-ledger"), "utf8"));
  const { report: ingested } = ingestTranscripts({ root: join(homedir(), ".claude", "projects"), codexRoot: join(homedir(), ".codex", "sessions"), since, ledger, rowRepo: rowRepository, storePath, now });
  using index = openTraceIndex(storePath);
  const report = wakeCache({ events: repriceEvents(wakeCacheEvents(index)), window: { from: since, to: until } });
  console.log(json ? JSON.stringify(report, null, 2) : renderWakeCache(report, { footer: ["", ...ingestLines(ingested)] }));
}

/** `--wake-outcomes`: ingest (which settles the outcomes of the wakes whose windows have closed), then print the split of the window's wakes. */
export async function mainWakeOutcomes() {
  const { since, until, store: storePath, json } = parseWakeOutcomesArguments(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../../project/project-config.ts");
  const { report: ingested } = ingestHome({ since, storePath, rowRepo: homeProjectDeclaration().tracker[0].repo });
  using index = openTraceIndex(storePath);
  const split = outcomeSplit({ events: wakeOutcomeEvents(index, { from: since, to: until }), window: { from: since, to: until } });
  const reader = `reader: outcome and runId of each wake event, set by \`settleWakeOutcomes\` (src/trace/trace.ts) from the \`gh\` ledgers' lines in the store, the turns' command text and tool calls, and the two prompt:session logs; `
    + `${ingested.outcomes?.countedHours ?? 0} UTC hours are counted by the ledger with no shortfall in the store; ${ingested.outcomes?.settled ?? 0} wake outcomes written by this run, ${ingested.outcomes?.pending ?? 0} waiting for a batch (written together once the oldest is ${SETTLE_AFTER_MS / MS_PER_HOUR} hours old)`;
  console.log(json ? JSON.stringify(split, null, 2) : renderOutcomeSplit(split, { footer: ["", reader, ...ingestLines(ingested)] }));
}
