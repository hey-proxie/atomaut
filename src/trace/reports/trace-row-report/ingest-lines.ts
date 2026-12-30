/**
 * The footer lines that say what this run's ingest read, and from when the state holds the transcripts.
 */

import type { IngestReport } from "../../ingest/store-ingest.types.ts";
import type { DeferralsReport } from "../../ingest/store-ingest/deferral-logs.types.ts";
import { ghIngestLines } from "../../shell-commands/gh-calls/report-lines.ts";
import { isoMinute } from "../../trace-time.ts";

/**
 * The transcript half of the footer: what this run read, and from when the state holds the transcripts, so an absence before that is not read as "nothing happened".
 * @param ingested the transcript ingest report
 */
export function ingestLines(ingested: IngestReport) {
  const lines = [`ingested ${ingested.read} transcripts (${ingested.bytesRead} bytes read; ${ingested.unchanged} unchanged since the last run); ${ingested.unreadableLines} unreadable lines; `
    + `${ingested.failed.length} files failed${ingested.failed.map((f) => `\n  ${f}`).join("")}`, `${ingested.codexRead} of those were Codex reviewer sessions (read from ~/.codex/sessions, never written)`];
  if (ingested.coldStart) lines.push(`COLD START (every transcript in the window read from its first byte): ${ingested.coldStart}`);
  for (const reason of ingested.reread) lines.push(`read again from byte 0: ${reason}`);
  if (ingested.heldBack > 0) lines.push(`${ingested.heldBack} messages written in the last 5 minutes are held back to the next run (a message may still be gaining blocks, and its turn is built from the last)`);
  if (ingested.ghCalls) lines.push(...ghIngestLines(ingested.ghCalls));
  if (ingested.deferrals) lines.push(...deferralIngestLines(ingested.deferrals));
  lines.push(transcriptStateLine(ingested));
  return lines;
}

/**
 * The footer line that says from when the state holds the transcripts, so an absence before that is not read as "nothing happened".
 * @param ingested the transcript ingest report
 */
function transcriptStateLine(ingested: IngestReport): string {
  return `TRANSCRIPT STATE: holds each transcript from the run that first read it, the first run being ${isoMinute(ingested.firstRunAt)}Z over transcripts modified after ${isoMinute(ingested.firstRunSince)}Z. `
    + "A transcript is read from its first byte then, but one last modified before that window is not in the store: absence before it is not \"nothing happened\".";
}

/**
 * The deferral half of the ingest footer.
 * @param report the deferral ingest report
 */
function deferralIngestLines(report: DeferralsReport) {
  const lines = [`deferral logs: ${report.read} read, ${report.unchanged} unchanged since the last run, ${report.spans} spans, ${report.added} new to the store`];
  for (const file of report.absent) lines.push(`  no log at ${file}: the gate has not ticked since it began writing one, so NO deferral span is held`);
  for (const file of report.failed) lines.push(`  failed: ${file}`);
  for (const reason of report.reread) lines.push(`  read again from byte 0: ${reason}`);
  return lines;
}
