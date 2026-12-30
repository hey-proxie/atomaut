/** Every claimed row that declares a sweep, read from the tracker and the code repositories' open pull requests. */
import { claimRecordOf } from "../../claims/claim-record.ts";
import type { RowComment } from "../../claims/claim-record.types.ts";
import { gh, lookup } from "../../merge-guard/lookups.ts";
import { rows } from "../../plugins/rows.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { REPO } from "../../project/project-identity.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { declaredClosedRows } from "../../row-claim/overlap/file-overlap-rule.ts";
import { claimedRegionsOf } from "../../row-claim/overlap/file-overlap-rule/region-reads.ts";
import { readClaimedRows } from "../../ticket-port/rows-by-label.ts";
import { doesDeclareSweep, openRestListing } from "../../trunk/blast-radius.ts";
import type { ClaimOf, ListedRow, PullOpeningsOf, PullRequestDate, SweepReads, SweepRow } from "../sweep-window.types.ts";
import { OVERRUN_MARKER, STALLED_MARKER } from "./window-state.ts";

const sessionOf = (row: ListedRow): string | null => (row.labels ?? []).map((label) => label.name).find((name) => name.startsWith(SESSION_PREFIX))?.slice(SESSION_PREFIX.length) ?? null;

/**
 * Is a report already on the row from after the claim? An older one belongs to an earlier claim of the same row.
 * @param comments the row's comments
 * @param claimedAt the time the claim was made
 * @param marker the text that marks the report
 */
const isReportedSince = (comments: RowComment[], claimedAt: number, marker: string): boolean =>
  comments.some((comment) => String(comment.body ?? "").includes(marker) && Date.parse(String(comment.createdAt ?? "")) >= claimedAt);

/**
 * EVERY CLAIMED ROW THAT DECLARES A SWEEP, with its Region and its window's two times, or `null` when any read failed: INCONCLUSIVE, never "no sweep" -- a freeze that cannot be
 * read must not pass as one that is not there. With no sweep claimed (the usual case) it costs the one list read the claim already makes.
 *
 * The box counts from the LATER of the pull request opening and the claim: a pull request open before the claim (an adopted one) must not start the box before the window did.
 * The reads go through the injected `run`, so a test reaches no network.
 * @param reads the GitHub reader, the tracker repository and the code repositories, each live when omitted
 * @param reads.run runs a `gh` call and returns its output
 * @param reads.repo the tracker repository the claimed rows are in
 * @param reads.repos the code repositories whose pull requests are read
 */
export function readSweepWindows({ run = gh, repo: repository = REPO, repos = homeProjectDeclaration().code }: SweepReads = {}): SweepRow[] | null {
  return lookup(() => claimedSweepRows({ run, repo: repository, repos }));
}

function claimedSweepRows({ run, repo, repos }: Required<SweepReads>): SweepRow[] {
  const sweeps = listClaimedRows({ run, repo }).filter((row) => doesDeclareSweep(String(row.body ?? "")));
  if (sweeps.length === 0) return [];
  const regions = new Map((claimedRegionsOf(sweeps) ?? []).map((region) => [region.number, region.files]));
  const opened = prOpenTimes({ run, repo, repos });
  return sweeps.filter((row) => regions.has(row.number)).map((row) => {
    const { claimedAt, reported } = claimOf(row.number, { run, repo });
    const prAt = opened.get(row.number);
    return { number: row.number, session: sessionOf(row), files: regions.get(row.number) as string[], claimedAt, prOpenedAt: prAt === undefined ? null : Math.max(prAt, claimedAt), reported };
  });
}

/**
 * Reads the claimed rows as `lookupClaimedRegions` does, on purpose: gh answers an identical repeated read from disk for 20 seconds, so the claim's second look costs no API call. It uses no search query, see {@link readClaimedRows}.
 * @param reads the GitHub reader and the tracker repository
 * @param reads.run runs a `gh` call and returns its output
 * @param reads.repo the tracker repository the rows are in
 */
function listClaimedRows({ run, repo }: Required<Pick<SweepReads, "run" | "repo">>): ListedRow[] {
  return readClaimedRows({ run, repo });
}

/**
 * When each row's pull request opened: the EARLIEST open one declaring `Closes #<row>`, in any code repository the project declares.
 * @param reads the GitHub reader, the tracker repository and the code repositories
 * @param reads.run runs a `gh` call and returns its output
 * @param reads.repo the tracker repository the rows are in
 * @param reads.repos the code repositories to scan
 */
function prOpenTimes({ run, repo, repos }: Required<SweepReads>): Map<number, number> {
  const opened = new Map<number, number>();
  for (const { repo: codeRepository } of repos) recordOpenings(opened, openRestListing<PullRequestDate>(run, codeRepository, "pulls"), { codeRepository, trackerRepo: repo });
  return opened;
}

function recordOpenings(opened: Map<number, number>, pulls: PullRequestDate[], options: PullOpeningsOf): void {
  for (const pr of pulls) recordOpening(opened, pr, options);
}

function recordOpening(opened: Map<number, number>, pr: PullRequestDate, { codeRepository, trackerRepo }: PullOpeningsOf): void {
  const at = Date.parse(String(pr.created_at ?? ""));
  if (Number.isNaN(at)) return;
  const rows = declaredClosedRows(pr.body ?? undefined, { prRepo: codeRepository, trackerRepo });
  for (const row of rows) opened.set(row, Math.min(at, opened.get(row) ?? at));
}

/**
 * The claim record's time and the reports already made, from the row's comments. Throws when the row has no claim record: a window with no start cannot be judged.
 * @param row the number of the claimed row
 * @param reads the GitHub reader and the tracker repository
 * @param reads.run runs a `gh` call and returns its output
 * @param reads.repo the tracker repository the row is in
 */
function claimOf(row: number, { run, repo }: Required<Pick<SweepReads, "run" | "repo">>): ClaimOf {
  const comments: RowComment[] = rows().commentsOfRowIn({ repo, number: row, run });
  const record = claimRecordOf(comments);
  if (record === null) throw new Error(`#${row} is claimed but carries no claim record`);
  return { claimedAt: record.at, reported: { stalled: isReportedSince(comments, record.at, STALLED_MARKER), overrun: isReportedSince(comments, record.at, OVERRUN_MARKER) } };
}
