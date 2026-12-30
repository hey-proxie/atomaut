/**
 * The report of one row or pull request: as text, JSON or swimlanes.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { stateEntryPath } from "../../host/host-config.ts";
import { DEFERRAL_LOG_FILE } from "../../queue/deferral-log.ts";
import { parseLedger } from "../../readings/wakes-per-row.ts";
import { ghApi } from "../github-reads/github-budget.ts";
import { countingGh } from "../github-reads/github-events.ts";
import { ghLedgerFiles, promptLogFiles } from "../ingest/trace-host-files.ts";
import { readRowStore } from "../reports/report-reading.ts";
import { swimlane } from "../reports/swimlane.ts";
import { render,subjectsOf, waterfallsOf } from "../reports/trace-row-report.ts";
import { repriceEvents } from "../store/spend/reprice.ts";
import { storedFormOf } from "../store/stored-form.ts";
import { parseArguments } from "../trace-arguments.ts";
import { ingestTranscripts } from "./ingest-run.ts";
import type { RowIngestRead, SubjectEvents, SwimlaneFile,SwimlanesWrite } from "./row-report.types.ts";
import { resolveSubject } from "./subject.ts";

/**
 * The report of one row or pull request: its events, in order, from the store and GitHub.
 * @param argv the arguments of the command
 */
export async function mainRow(argv: string[]) {
  const { number, since, store: storePath, json, html, out } = parseArguments(argv);
  const rowRepository = await homeRowRepository();
  const { report: ingested } = ingestRowReport({ since, storePath, rowRepo: rowRepository });
  const gh = countingGh(ghApi);
  const { rows, prs } = resolveSubject(number, rowRepository, gh);
  const { github, events, held } = readRowStore({ storePath, rows, prs, rowRepo: rowRepository, gh, isText: !html && !json });
  const now = Date.now();
  if (html) return writeSwimlanes({ out: out as string, subjects: subjectsOf({ rows, prs, number, events }), now, github });
  console.log(json ? JSON.stringify({ number, rows, prs, github, waterfalls: waterfallsOf({ rows, prs, number, events, now }), events: repriceEvents(events).map(storedFormOf) }, null, 2) : render({ number, rows, prs, events, ingest: ingested, github, held, now }));
}

/**
 * The repository the rows of the home project are in, as owner/name.
 */
async function homeRowRepository(): Promise<string> {
  const { homeProjectDeclaration } = await import("../../project/project-config.ts");
  return homeProjectDeclaration().tracker[0].repo;
}

/**
 * The transcripts, the wake ledger and the gh ledgers of the home, ingested into the store for one row's report.
 * @param ingest the window, the store path and the repository of the rows
 * @param ingest.since the earliest modification time read
 * @param ingest.storePath the path of the store
 * @param ingest.rowRepo the repository of the rows, as owner/name
 */
function ingestRowReport({ since, storePath, rowRepo }: RowIngestRead) {
  const cache = stateEntryPath("");
  const ledger = parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8"));
  return ingestTranscripts({ root: join(homedir(), ".claude", "projects"), codexRoot: join(homedir(), ".codex", "sessions"), since, ledger, rowRepo, storePath, ghLedgers: ghLedgerFiles(), deferralLogs: [join(cache, DEFERRAL_LOG_FILE)], promptLogs: promptLogFiles(cache) });
}

/**
 * `--html --out <path>`: one page, the swimlane of the row. A number that names several rows (a pull request closing two) writes one page per row, the row's number before the extension, so none overwrites another.
 * @param swimlanes the file to write, the subjects, the time, and the GitHub reading
 * @param swimlanes.out the path to write, with its extension
 * @param swimlanes.subjects the rows or pull request and their events
 * @param swimlanes.now the time of the reading
 * @param swimlanes.github the GitHub calls made, the events read, and the events new to the store
 */
export function writeSwimlanes({ out, subjects, now, github }: SwimlanesWrite) {
  const isSeveral = subjects.length > 1;
  for (const subject of subjects) {
    const path = isSeveral ? out.replace(/(\.html?)?$/, (extension) => `-${subject.title.replaceAll(/\W+/g, "-")}${extension}`) : out;
    writeSwimlane(subject, { path, now, github });
  }
}

function writeSwimlane({ title, found }: SubjectEvents, { path, now, github }: SwimlaneFile) {
  writeFileSync(path, swimlane({ events: found, now, title }));
  console.log(`wrote ${path}: the swimlane of ${title}, ${found.length} events; GitHub: ${github.calls} REST calls (gh api), ${github.added} events new to the store`);
}
