/**
 * Files one triage row for each outside pull request idle for seven days, and reads back the rows already filed so each idle episode is filed once. Filing a row wakes no session.
 */
import { subjectRef } from "../review/review-attribution.ts";
import { REPO } from "../project/project-identity.ts";
import { reviewTrustOf, OUTSIDE } from "../review/review-trust.ts";
import type { DeclaredIdentities } from "../review/review-trust.types.ts";
import { PROJECT_NUMBER, PROJECT_OWNER } from "../board/board-snapshot-scope.ts";
import { createRow } from "../ticket-port/approved-unqueued-reads.ts";
import { readRowsByLabel } from "../ticket-port/rows-by-label.ts";
import { ensureTriageLabel } from "../ticket-port/outside-idle-writes.ts";
import { boardFiledRow } from "../ticket-port/board-filed-row.ts";
import { BACKLOG_LABEL, OUT_OF_RELEASE_LABEL } from "../project/project-vocabulary.ts";
import { attempt } from "../lib/attempt.ts";

/**
 * An outside pull request idle this long files one triage row and wakes no session. Ordering such a pull request for its review only means nothing else would
 * ever move it, and the row is the orchestrator's to triage. Literal milliseconds: this file is leaf-shaped, see the top of this file.
 */
export const OUTSIDE_IDLE_MS = 7 * 24 * 60 * 60 * 1000;
/** The label a triage row carries. A row is found again by the marker in its body, which is what makes the second tick file nothing. */
export const OUTSIDE_IDLE_LABEL = "outside-pr-idle";

type GhRun = (args: string[]) => string;

/**
 * Files one triage row for each outside pull request idle at `nowMs` whose episode has no row yet, and returns how many it filed. OFF files nothing and
 * reads nothing. A read that refuses files nothing and is logged, so the next tick retries; a board that refuses is logged, and the row stays filed.
 * @param prs the open pull requests
 * @param options the identities, the clock, the runner, the log, the switch and the reader of filed rows
 * @param options.declared the identities the org declares
 * @param options.nowMs the clock, in milliseconds
 * @param options.run runs `gh` with the given arguments and returns its output
 * @param options.log where a line about a failed read or write goes
 * @param options.enabled whether the triage is on at all
 * @param options.readFiled reads the bodies of the triage rows already filed; the open and closed ones by default
 */
export function fileOutsideIdleTriage(prs: any[], { declared, nowMs, run, log, enabled, readFiled = readOutsideIdleBodies }: {
  declared: DeclaredIdentities; nowMs: number; run: GhRun; log: (line: string) => void; enabled: boolean; readFiled?: (run: GhRun) => string[];
}): number {
  if (!enabled) return 0;
  const idle = outsideIdlePrs(prs, declared, nowMs);
  if (idle.length === 0) return 0;
  const filed = readFiledBodies(readFiled, { run, log });
  if (filed === null) return 0;
  return fileIdleEpisodeRows(idle, { filed, run, log });
}

/**
 * The bodies of the triage rows, open and closed: a closed row still says its episode was filed, so it is not filed again. Throws when `gh` refuses.
 * @param run runs `gh` with the given arguments and returns its output
 */
export function readOutsideIdleBodies(run: GhRun): string[] {
  return (["OPEN", "CLOSED"] as const).flatMap((state) =>
    readRowsByLabel({ label: OUTSIDE_IDLE_LABEL, state, select: "number body", run }).map((row) => String(row.body ?? "")));
}

/**
 * The outside pull requests last updated `OUTSIDE_IDLE_MS` or more before `nowMs`. An `updatedAt` that does not parse is NOT idle: nothing is accused on a read that did not say.
 * @param prs the open pull requests
 * @param declared the identities the org declares
 * @param nowMs the clock, in milliseconds
 */
export function outsideIdlePrs(prs: any[], declared: DeclaredIdentities, nowMs: number): any[] {
  return prs.filter((pr) => {
    if (reviewTrustOf(pr, declared) !== OUTSIDE) return false;
    const touched = Date.parse(String(pr?.updatedAt ?? ""));
    return Number.isFinite(touched) && nowMs - touched >= OUTSIDE_IDLE_MS;
  });
}

function readFiledBodies(readFiled: (run: GhRun) => string[], { run, log }: { run: GhRun; log: (line: string) => void }): string[] | null {
  try {
    return readFiled(run);
  } catch (error) {
    log(`outside-pr-idle: could not read the triage rows (${String((error as Error).message).split("\n")[0]}); the next tick retries\n`);
    return null;
  }
}

function fileIdleEpisodeRows(idle: any[], { filed, run, log }: { filed: string[]; run: GhRun; log: (line: string) => void }): number {
  let count = 0;
  for (const pr of idle) {
    if (fileIdlePullRequestRow(pr, { filed, run, log })) count++;
  }
  return count;
}

function fileIdlePullRequestRow(pr: any, { filed, run, log }: { filed: string[]; run: GhRun; log: (line: string) => void }): boolean {
  const row = outsideIdleTriage(pr);
  if (filed.some((body) => body.includes(row.marker))) return false;
  const number = createTriageRow(row, { run, log });
  if (number === null) return false;
  boardTriageRow(number, { run, log });
  return true;
}

/**
 * The row for one idle pull request. The marker keys the EPISODE, the `updatedAt` that made it idle: a second tick reads the same idleness and finds
 * the row, while a touch followed by another idle week is a new episode and a new row.
 * @param pr the idle outside pull request
 */
export function outsideIdleTriage(pr: any): { marker: string; title: string; body: string } {
  const ref = subjectRef(pr.repoKey, pr.number);
  const marker = `<!-- ${OUTSIDE_IDLE_LABEL}:${ref}@${pr.updatedAt} -->`;
  return { marker, title: `Outside PR ${ref} idle for 7 days: triage`, body: triageRowBody(pr, ref, marker) };
}

function triageRowBody(pr: any, ref: string, marker: string): string {
  return [
    marker,
    `Outside pull request ${ref} (https://github.com/${pr.repo}/pull/${pr.number}) has not been updated since ${pr.updatedAt}.`,
    "",
    "An outside pull request is ordered for its review only (`prs.ownerRouting`), so no session will move it. This row is for the orchestrator to triage: close it, hand it back, or find it a reviewer.",
    "",
    "Filing this row woke no session.",
  ].join("\n");
}

function createTriageRow(row: ReturnType<typeof outsideIdleTriage>, { run, log }: { run: GhRun; log: (line: string) => void }): number | null {
  try {
    ensureTriageLabel({ repo: REPO, label: OUTSIDE_IDLE_LABEL, description: "An outside pull request idle for 7 days", run });
    return createRow({ repo: REPO, title: row.title, labels: [OUTSIDE_IDLE_LABEL], body: row.body, run });
  } catch (error) {
    log(`outside-pr-idle: could not file the row for ${row.marker} (${String((error as Error).message).split("\n")[0]}); the next tick retries\n`);
    return null;
  }
}

function boardTriageRow(number: number, { run, log }: { run: GhRun; log: (line: string) => void }): void {
  const boarded = attempt(() => boardFiledRow({ repo: REPO, number, owner: PROJECT_OWNER, projectNumber: PROJECT_NUMBER, status: "Backlog", labels: [BACKLOG_LABEL, OUT_OF_RELEASE_LABEL], run }));
  if (!boarded.ok) log(`outside-pr-idle: filed #${number} but could not board it (${String((boarded.error as Error).message).split("\n")[0]})\n`);
}
