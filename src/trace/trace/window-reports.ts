/**
 * `--aggregate` and `--map`: the reports over the merged rows of a window.
 */

import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { measure,readInstances, readTranscripts } from "../../readings/wakes-per-row.ts";
import { renderAggregate } from "../aggregate/render.ts";
import { aggregate } from "../aggregate/report.ts";
import { claimsOf } from "../aggregate/row-figures.ts";
import { weekStart } from "../aggregate/tallies.ts";
import { githubSummary } from "../github-reads/github-budget.ts";
import { readMergePaths } from "../ingest/trace-merged-paths.ts";
import { buildMap } from "../reports/map.ts";
import { ofAggregate, ofMap } from "../reports/report-reading.ts";
import { NOT_HELD } from "../reports/trace-row-report.ts";
import { ingestLines } from "../reports/trace-row-report/ingest-lines.ts";
import { repriceEvents } from "../store/spend/reprice.ts";
import { parseAggregateArguments, parseMapArguments } from "../trace-arguments.ts";
import { MS_PER_DAY,WEEK_DAYS } from "../trace-time.ts";
import { readSources } from "./report-sources.ts";
import type { HomeMergePathsRead, WeeklyReadRun } from "./window-reports.types.ts";

/**
 * Under `--json 1` the log lines go to stderr, so stdout is the JSON and nothing before it. A skipped spare-cycles line is named, never silently dropped: the aggregate still prints, and says what it did not read.
 */
export async function mainAggregate() {
  const { since, store: storePath, json, budget } = parseAggregateArguments(process.argv.slice(2));
  const { rowRepo, cache, now, ledger, events, ingested, pulls, openRows, unreadRows, github, moves, trackerOf } = await readSources({ since, storePath, budget, log: json ? console.error : console.log, select: ofAggregate });
  const starts = Array.from({ length: Math.floor((weekStart(now) - since) / (WEEK_DAYS * MS_PER_DAY)) + 1 }, (_, week) => since + week * WEEK_DAYS * MS_PER_DAY);
  const { readings, unreadable, skippedInstances } = wakesPerRowByWeek({ starts, pulls, rowRepo, claims: claimsOf(events), ledger, cache });
  const held = { from: ingested.firstRunSince, basis: `the ingest state's first run, ${new Date(ingested.firstRunAt).toISOString()}, over transcripts modified after that time` };
  const { paths: pullPaths, note } = await readMergePathsOfHome({ rowRepo, since });
  const result = aggregate({ events, pulls, rowRepo, now, since, held, readings, unreadable: [...new Set([...ingested.failed, ...unreadable])], unreadRows, openRows: openRows ?? undefined, moves, pullPaths, trackerOf });
  const skipped = skippedInstances > 0 ? [`spare-cycles: ${skippedInstances} unparseable line${skippedInstances === 1 ? "" : "s"} skipped, not read as instances (agent-org#1122)`] : [];
  if (json) for (const line of skipped) console.error(line);
  console.log(json ? JSON.stringify(result, null, 2) : renderAggregate(result, { ingestFooter: ["", ...ingestLines(ingested), githubSummary({ github, budget, unread: unreadRows.length }), ...(note ? [note] : []), ...skipped, NOT_HELD] }));
}

/**
 * The changed paths of the merged pull requests, read from the home checkout's own `origin/main`.
 * @param reading the repository of the rows and the start of the window
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.since the earliest merge time
 */
async function readMergePathsOfHome({ rowRepo, since }: HomeMergePathsRead) {
  const { HOME_CHECKOUT } = await import("../../project/project-config.ts");
  return readMergePaths({ checkout: HOME_CHECKOUT, rowRepo, since });
}

/**
 * wakes-per-row's reading of each week, from the same pulls, so its counts are the ones the aggregate compares its own with.
 * @param weeks the start of each week and what the weeks are read from
 * @param weeks.starts the start of each week, in milliseconds
 * @param weeks.pulls the merged pull requests
 * @param weeks.rowRepo the repository of the rows, as owner/name
 * @param weeks.claims when each row was claimed
 * @param weeks.ledger the entries of the wake ledger
 * @param weeks.cache the directory of the wake ledger and the instances
 */
function wakesPerRowByWeek({ starts, pulls, rowRepo, claims, ledger, cache }: WeeklyReadRun) {
  const transcripts = readTranscripts(join(homedir(), ".claude", "projects"), starts[0]);
  const { instances, skipped } = readInstances(cache);
  const claimedAt = new Map([...claims].map(([row, at]) => [row, at as number | null]));
  const readings = new Map(starts.map((start) => [start, measure({ window: { from: start, to: start + WEEK_DAYS * MS_PER_DAY }, pulls, transcripts, ledger, instances, claimedAt, rowRepo }).rows]));
  return { readings, unreadable: transcripts.flatMap((transcript) => (transcript.ok ? [] : [transcript.file])), skippedInstances: skipped };
}

export async function mainMap() {
  const { since, store: storePath, out, budget, filter } = parseMapArguments(process.argv.slice(2));
  const { rowRepo, now, events, pulls, unreadRows, github } = await readSources({ since, storePath, budget, log: console.log, select: ofMap });
  writeFileSync(out, buildMap({ events: repriceEvents(events), pulls, rowRepo, window: { from: since, to: now }, filter, generatedAt: now }));
  console.log(`wrote ${out}: the merged rows since ${new Date(since).toISOString()}; ${githubSummary({ github, budget, unread: unreadRows.length })}`);
}
