/**
 * The incident rows of a shared failure: the row that holds its pull requests, the update of the pull requests a merged fix owes, and what the rows say of each group.
 */
import { REPO } from "../project/project-identity.ts";
import { PROJECT_NUMBER, PROJECT_OWNER } from "../board/board-snapshot-scope.ts";
import { BACKLOG_LABEL, OUT_OF_RELEASE_LABEL } from "../project/project-vocabulary.ts";
import { boardFiledRow } from "../ticket-port/board-filed-row.ts";
import { rows } from "../plugins/rows.ts";
import type { SharedFailureRowRead } from "../plugins/contracts/code-host-rows-classes.types.ts";
import { attempt } from "../lib/attempt.ts";
import { notedAs, readSignature, type RedPr, type Run, type SharedGroup, type Standing } from "./shared-failure-groups.ts";

export const SHARED_FAILURE_LABEL = "ci-shared-failure";
/** A fix this young is still the notified PRs' to refresh; the detector waits this long before it takes a PR nobody noted. */
const REFRESH_GRACE_MS = 10 * 60 * 1000;
const MAX_INCIDENT_ROWS = 20;
/** An OPEN incident row older than this with no claim is named in the gate's log (#1557). It does NOT release its holds: a hold waits for the row to close. */
export const HOLD_MAX_MS = 15 * 60 * 1000;
/** A closed incident's signature is not filed again for this long, unless a PR the row never named joins it. */
const QUIET_AFTER_CLOSE_MS = 24 * 60 * 60 * 1000;
const BOARD_STATUS = "Backlog";
const PRS_LINE = /^Shared-failure-prs: (.*)$/m;
const FAILED_LINE = /^Refresh-failed: (.*)$/m;
const REFRESHED_LINE = /^Refreshed-at: /m;
const CHECK_LINE = /^Check: (.*)$/m;
const listOf = (body: string, line: RegExp): string[] => (line.exec(body)?.[1] ?? "").split(",").map((s) => s.trim()).filter((s) => s !== "");

export type IncidentRow = SharedFailureRowRead;

const hashOf = (key: string): string => {
  let hash = 0;
  // eslint-disable-next-line unicorn/prefer-code-point -- rows on the tracker carry this hash, and a code point gives another one for an emoji
  for (const ch of key) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
  return hash.toString(16).padStart(8, "0");
};
export const markerOf = (key: string): string => `<!-- ${SHARED_FAILURE_LABEL}:${hashOf(key)} -->`;

/**
 * #5039: THE INCIDENT ROWS, READ WITHOUT SEARCH (see rows-by-label.ts), and a FAILED READ THROWS: it used to answer `[]`, which read as "no
 * incident row", so a tick that could not list them filed a second row for the same failure. The two callers that file or join catch it.
 * @param run the gh reader
 * @param state whether the open or the closed rows are read
 */
export const readRows = (run: Run, state: "open" | "closed"): IncidentRow[] =>
  rows().sharedFailureRowsOf({ label: SHARED_FAILURE_LABEL, state, newest: MAX_INCIDENT_ROWS, run });

const bodyOf = (group: SharedGroup, prs: readonly string[]): string => [
  `A failure shared by ${prs.length} open pull request(s), found by the gate: one incident, and the workers of these PRs are not woken for it.`, "",
  "SIGNAL for `orchestrator`: the pull requests this row names are HELD until it closes, so the fix to the shared failure is the work. It is on the board at Backlog so the failure is visible and can be routed.", "",
  `Check: ${group.signature.check}`, `Step: ${group.signature.step}`, `First error line: ${group.signature.line}`, "",
  `Shared-failure-prs: ${prs.join(", ")}`, "",
  "When the pull request that closes this row MERGES, the gate updates each PR above from main so CI runs against the fix. Close this row with the fix's `Closes`.", markerOf(group.key),
].join("\n");

const parseRef = (ref: string): { repo: string; number: number } | null => {
  const match = /^([^/\s]+\/[^#\s]+)#(\d+)$/.exec(ref);
  return match === null ? null : { repo: match[1], number: Number(match[2]) };
};

const mergedFixAt = (row: IncidentRow, run: Run): number | null => {
  for (const pr of row.closedBy) {
    const mergedAt = mergedAtOfClosedPr({ pr, run });
    if (mergedAt !== null) return mergedAt;
  }
  return null;
};

const mergedAtOfClosedPr = ({ pr, run }: { pr: { number: number; repo?: string }; run: Run }): number | null => {
  const read = attempt(() => rows().pullMergedAtOf({ repo: String(pr.repo), number: pr.number, run }));
  return read.ok && read.value !== null ? Date.parse(read.value) : null;
};

export const refusedOf = (incidents: readonly IncidentRow[]): string[] => incidents.flatMap((row) => listOf(String(row.body), FAILED_LINE));

/**
 * THE FIX REFRESHES ITS VICTIMS. Each closed incident row not yet `Refreshed-at` whose closing pull request
 * merged is handled once: its noted PRs, still open and behind, are updated; a refusal is written as `Refresh-failed:`; then the row is stamped. Returns what was refreshed and what refused.
 * @param args the gh reader, the log, the clock and the open red pull requests
 * @param args.run the gh reader
 * @param args.log the line writer
 * @param args.nowMs the instant now, in milliseconds
 * @param args.open the open red pull requests
 */
export function refreshFixed({ run, log, nowMs = Date.now(), open = [] }: {
  run: Run; log: (line: string) => void; nowMs?: number; open?: readonly RedPr[];
}): { refreshed: string[]; refused: string[] } {
  const refreshed: string[] = [];
  const refused: string[] = [];
  for (const row of readRows(run, "closed").filter((r) => !REFRESHED_LINE.test(String(r.body)))) {
    refreshRow(row, { open, run, log, nowMs, refreshed, refused });
  }
  return { refreshed, refused };
}

type RefreshScope = { open: readonly RedPr[]; run: Run; log: (line: string) => void; nowMs: number; refreshed: string[]; refused: string[] };

function refreshRow(row: IncidentRow, scope: RefreshScope): void {
  const mergedAt = mergedFixAt(row, scope.run);
  if (mergedAt === null) return;
  const noted = listOf(row.body, PRS_LINE);
  const late = scope.nowMs - mergedAt >= REFRESH_GRACE_MS ? lateVictims(row, { open: scope.open, mergedAt, run: scope.run }).filter((ref) => !noted.includes(ref)) : [];
  const failed = refreshVictims([...noted, ...late], scope);
  scope.refused.push(...failed);
  stamp(row, { late, failed, run: scope.run, log: scope.log, nowMs: scope.nowMs });
}

function refreshVictims(victims: readonly string[], scope: RefreshScope): string[] {
  const failed: string[] = [];
  victims.forEach((ref) => {
    const outcome = refreshVictim(ref, scope.run);
    if (outcome === "refreshed") scope.refreshed.push(ref);
    if (outcome === "failed") failed.push(ref);
  });
  return failed;
}

function refreshVictim(ref: string, run: Run): "refreshed" | "failed" | "skipped" {
  const parsed = parseRef(ref);
  if (parsed === null) return "skipped";
  if (!stillOpenAndBehind(parsed.repo, parsed.number, run)) return "skipped";
  return updateBranch(parsed.repo, parsed.number, run) ? "refreshed" : "failed";
}

function stamp(row: IncidentRow, { late, failed, run, log, nowMs }: { late: string[]; failed: string[]; run: Run; log: (line: string) => void; nowMs: number }): void {
  const prior = listOf(row.body, FAILED_LINE);
  const lines = [
    ...(late.length > 0 ? [`Late-victims: ${late.join(", ")}`] : []),
    ...(failed.length + prior.length > 0 ? [`Refresh-failed: ${[...new Set([...prior, ...failed])].join(", ")}`] : []),
    `Refreshed-at: ${new Date(nowMs).toISOString()}`,
  ];
  const stamped = attempt(() => rows().setRowBody({ number: row.number, body: `${row.body}\n\n${lines.join("\n")}`, run }));
  if (!stamped.ok) log(`ci-shared-failure: refreshed but could not stamp #${row.number} (${String((stamped.error as Error).message).split("\n")[0]}); the next tick tries again\n`);
}

/**
 * Open PRs red on the incident's check since BEFORE the fix merged, whose failure matches the incident's: the ones nobody noted.
 * @param row the incident row
 * @param args the open red pull requests, the fix's merge instant and the gh reader
 * @param args.open the open red pull requests
 * @param args.mergedAt the instant the fix merged, in milliseconds
 * @param args.run the gh reader
 */
function lateVictims(row: IncidentRow, { open, mergedAt, run }: { open: readonly RedPr[]; mergedAt: number; run: Run }): string[] {
  const check = CHECK_LINE.exec(row.body)?.[1]?.trim();
  const wanted = /^First error line: (.*)$/m.exec(row.body)?.[1]?.trim();
  if (check === undefined || wanted === undefined) return [];
  return open.filter((pr) => pr.checks.some((c) => c.name === check && Date.parse(String(c.completedAt)) < mergedAt && readSignature(c, run)?.line === wanted)).map(notedAs);
}

/**
 * Whether the pull request is still open and behind main. A pull request whose state cannot be read is not touched.
 * @param repo the pull request's repository
 * @param number the pull request's number
 * @param run the gh reader
 */
function stillOpenAndBehind(repo: string, number: number, run: Run): boolean {
  const read = attempt(() => rows().openPullBehindBy({ repo, number, run }) ?? 0);
  return read.ok && read.value > 0;
}

/**
 * `PUT update-branch` for one pull request, `true` when GitHub accepted it, `false` when it refused (a conflict) -- never throws.
 * @param repo the pull request's repository
 * @param number the pull request's number
 * @param run the gh reader
 */
function updateBranch(repo: string, number: number, run: Run): boolean {
  return attempt(() => rows().updatePullBranch({ repo, number, run })).ok;
}

/**
 * File the incident row for `group`, or add its PRs to the open one. Returns the row number, or `null` when `gh` refused (the next tick retries).
 * A row whose board was refused is not reported filed, so the next tick joins it and boards it.
 * @param group the shared failure and the pull requests it holds
 * @param args the gh reader and the log
 * @param args.run the gh reader
 * @param args.log the line writer
 */
export function recordIncident(group: SharedGroup, { run, log }: { run: Run; log: (line: string) => void }): number | null {
  const filed = attempt(() => joinOrFile(group, run, log));
  if (filed.ok) return filed.value;
  log(`ci-shared-failure: could not file or join the incident for ${group.key} (${String((filed.error as Error).message).split("\n")[0]}); the next tick retries\n`);
  return null;
}

function joinOrFile(group: SharedGroup, run: Run, log: (line: string) => void): number | null {
  const found = readRows(run, "open").find((row) => String(row.body).includes(markerOf(group.key)));
  if (found === undefined) return fileIncident(group, run);
  const noted = listOf(found.body, PRS_LINE);
  const merged = [...new Set([...noted, ...group.noted])];
  if (merged.length !== noted.length) rows().setRowBody({ number: found.number, body: bodyOf(group, merged), run });
  if (!healBoard(found, run, log)) return null;
  return found.number;
}

/**
 * A row filed before #5405, or one whose boarding was refused, carries no release declaration: board it now. The row exists, so a refusal is logged, not thrown. Returns `false` when the board was refused.
 * @param row the incident row
 * @param run the gh reader
 * @param log the line writer
 */
function healBoard(row: IncidentRow, run: Run, log: (line: string) => void): boolean {
  if (row.labels?.includes(OUT_OF_RELEASE_LABEL)) return true;
  const boarded = attempt(() => boardIncident(row.number, run));
  if (boarded.ok) return true;
  log(`ci-shared-failure: could not board #${row.number} (${String((boarded.error as Error).message).split("\n")[0]}); the next tick retries\n`);
  return false;
}

/**
 * Boards the incident row on the home board. A row filed without its board card trips `row-off-board`, and nothing else can board it.
 * The card is added only when the issue is not on the board at all, since a second item-add is refused or duplicates it.
 * The labels go last, so a row carrying `out-of-release` already has its Status.
 * @param number the incident row's number
 * @param run the gh reader
 */
function boardIncident(number: number, run: Run): void {
  boardFiledRow({ repo: REPO, number, owner: PROJECT_OWNER, projectNumber: PROJECT_NUMBER, status: BOARD_STATUS, labels: [BACKLOG_LABEL, OUT_OF_RELEASE_LABEL], run });
}

/**
 * Files the incident row and boards it. A refused board throws, so the row is NOT reported filed: the next tick finds it by its marker and boards it then.
 * @param group the shared failure and the pull requests it holds
 * @param run the gh reader
 */
function fileIncident(group: SharedGroup, run: Run): number | null {
  const title = `CI failure shared by ${group.prs.length} PRs: ${group.signature.check}: ${group.signature.line}`.slice(0, 120);
  const number = rows().fileSharedFailureRow({ label: SHARED_FAILURE_LABEL, description: "One CI failure shared by several open pull requests", title, body: bodyOf(group, group.noted), run });
  if (number !== null) boardIncident(number, run);
  return number;
}

/**
 * WHAT THE ROWS SAY ABOUT `group` (#5098). The hold used to be recomputed from the live reds every tick, so closing the row released nothing: the same signature matched again, no OPEN
 * row carried its marker, and a fresh row was filed. A hold is now a reading of the row: an OPEN row holds until it closes, whatever its age and whether or not it is claimed (#1557: an
 * unclaimed row released every held worker at 15 minutes, which is the wake-up this file exists to stop). A row CLOSED within {@link QUIET_AFTER_CLOSE_MS} releases at once, unless a PR
 * it never named has joined.
 * @param group the shared failure and the pull requests it holds
 * @param args the open and closed incident rows and the clock
 * @param args.open the open incident rows
 * @param args.closed the closed incident rows
 * @param args.nowMs the instant now, in milliseconds
 */
export function standingOf(group: SharedGroup, { open, closed, nowMs }: { open: readonly IncidentRow[]; closed: readonly IncidentRow[]; nowMs: number }): Standing {
  const marker = markerOf(group.key);
  if (open.some((r) => r.body.includes(marker))) return { hold: true };
  const quiet = closed.find((r) => r.body.includes(marker) && nowMs - Date.parse(String(r.closedAt)) < QUIET_AFTER_CLOSE_MS
    && group.noted.every((ref) => listOf(r.body, PRS_LINE).includes(ref)));
  return quiet === undefined ? { hold: true } : { hold: false, why: "closed", row: quiet.number };
}
