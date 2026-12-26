// @ts-check
/**
 * Pure: rows, pull requests and the clock in, incidents and ledger events out. The live reads are `org-retro.ts`'s.
 */
import { closesReferences, extractClosesDeclaration } from "../acceptance-commands/acceptance-report-and-closure.ts";
import type { FailureEvent } from "./failure-ledger.types.ts";
import { ROW_NOT_FINISHABLE } from "../claims/idle-claim-incident.ts";
import type { LatestMergeInput, MergedRowOpenIncident, MergedRowOpenInput, MergedRowOpenSummary, NamedMerge, NamingPr, OpenRow, ReadPr, RowKey, RowRef } from "./merged-row-open-incident.types.ts";

const MINUTE_MS = 60_000;
const EPIC_LABEL = "epic";

/**
 * M: how long a row may stay open after its deliverable merged before that is an INCIDENT. THE ROW'S FIGURE (#4769), not a derived one: it covers the closer that runs after a
 * bot merge (`close-rows-for-merged-pr.ts`) and the tick that follows it, so what is left open past it is open on purpose or by neglect, and both are the class.
 */
export const MERGED_ROW_OPEN_MINUTES = 30;
export const MERGED_ROW_OPEN_MS = MERGED_ROW_OPEN_MINUTES * MINUTE_MS;

const keyOf = ({ repo, number }: RowKey): string => `${repo}#${number}`;

/** `owner/repo#7` or a bare `#7`: the shapes a `Closes: none` reason can name a row in. */
const NAMED_IN_REASON = /(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)/g;

/** A `Part of <ref>` or `Refs <ref>` line: the form a step writes beside its `Closes: none` to say it advances a row and does not finish it (#1550). */
const STEP_LINE = /^[ \t]*(?:part of|refs)\b([^\n]*)/gim;

const readPr = (pr: NamingPr): ReadPr => ({ pr, keys: deliverableKeys(pr) });

/**
 * THE ROWS A PULL REQUEST NAMES AS ITS DELIVERABLE: the `Closes` list, or a `Closes: none` line that names a row in its reason. Nothing else is read: `Refs #7`, `Part of #7`,
 * a row mentioned in prose and a branch are not a declaration, which is the reference-only case that is no incident. A malformed or missing `Closes` names nothing.
 * A bare number is the pull request's own repository's, as GitHub reads it.
 * #1550: a `Closes: none` reason that names a row a `Part of` or `Refs` line ALSO names is a step of that row, not its finish, so that row is freed. A `Closes` list is never
 * filtered (a pull request cannot both close a row and be part of it), and a row the step line does not name is still the deliverable.
 * The body is read through `extractClosesDeclaration`, the parser CI and `pr:open` use, so a body is read one way.
 * @param pr the pull request whose body is read
 */
function deliverableKeys(pr: NamingPr): Set<string> {
  const declaration = extractClosesDeclaration(pr.body ?? null);
  const keyed = (references: RowRef[]): string[] => references.map((reference) => keyOf({ repo: reference.repo ?? pr.repo, number: reference.number }));
  if (declaration.kind === "closes") return new Set(keyed(closesReferences(declaration)));
  if (declaration.kind !== "none") return new Set();
  const steps = new Set(keyed(stepReferences(pr.body ?? "")));
  return new Set(keyed(referencesInReason(declaration.reason)).filter((key) => !steps.has(key)));
}

export function referencesInReason(reason: string): RowRef[] {
  return reason.matchAll(NAMED_IN_REASON).map((match) => ({ repo: match[1] ?? null, number: Number(match[2]) })).toArray();
}

/**
 * The rows a body names as a step of, not as its finish: the references on its `Part of` and `Refs` lines.
 * @param body the pull request body
 */
function stepReferences(body: string): RowRef[] {
  return body.matchAll(STEP_LINE).flatMap((match) => referencesInReason(match[1])).toArray();
}

/**
 * THE INCIDENTS OF ONE READING: one per open row (claimed or not) whose deliverable pull request MERGED more than `MERGED_ROW_OPEN_MINUTES` ago.
 * THE NEWEST NAMING MERGE DECIDES, so a row a second pull request merged for 10 minutes ago is still inside the closer's grace, and its ref names that pull request: a later
 * merge on the same row is a second episode, a standing one is not.
 * NOT AN INCIDENT: an epic (it stays open on purpose, for its children); a row a still-open pull request also names (a second pull request is in flight); a row a merged pull
 * request only REFERS to; a merge at exactly M minutes or inside it.
 * `openPrs` defaults to none, which is a population nobody read as far as this function can tell, so the CALLER owns refusing to ask when it could not read them (`org-retro.ts`).
 * It exists because `idle-claim-incident.ts` sees only a claim with no pull request, and does not read the merge.
 * @param input the object of the reading
 * @param input.rows the open rows read
 * @param input.mergedPrs the merged pull requests read
 * @param input.openPrs the open pull requests read, none by default
 * @param input.now the clock, in milliseconds
 */
export function mergedRowOpenIncidents({ rows, mergedPrs, openPrs = [], now }: MergedRowOpenInput): MergedRowOpenIncident[] {
  const merged = mergedPrs.map(readPr);
  const open = openPrs.map(readPr);
  return rows.flatMap((row): MergedRowOpenIncident[] => {
    if (row.labels.includes(EPIC_LABEL) || open.some((candidate) => doesNameRow(candidate, row))) return [];
    const landed = latestMerge({ merged, row });
    if (landed === null || now - landed.at <= MERGED_ROW_OPEN_MS) return [];
    return [{ row, pr: landed.pr, openMinutes: Math.floor((now - landed.at) / MINUTE_MS), ref: `${keyOf(row)}@${keyOf(landed.pr)}` }];
  });
}

/**
 * The pull request is the row's deliverable: it declares the row, or it is the branch the row's claim record names.
 * @param candidate the pull request read, with the rows its body names
 * @param candidate.pr the pull request
 * @param candidate.keys the rows its body names
 * @param row the open row
 */
function doesNameRow({ pr, keys }: ReadPr, row: OpenRow): boolean {
  if (keys.has(keyOf(row))) return true;
  return typeof row.claimedBranch === "string" && row.claimedBranch !== "" && pr.headRefName === row.claimedBranch;
}

/**
 * The newest merge among the pull requests that name `row`, with when it merged. A `mergedAt` that is absent or does not parse is NOT a merge time: absence is not proof, so
 * such a pull request is never the one that decides (it neither makes an incident nor hides one).
 * @param input the object of the search
 * @param input.merged the merged pull requests read
 * @param input.row the open row
 */
function latestMerge({ merged, row }: LatestMergeInput): NamedMerge | null {
  const named = merged.filter((candidate) => doesNameRow(candidate, row))
    .map(({ pr }) => ({ pr, at: Date.parse(pr.mergedAt ?? "") }))
    .filter(({ at }) => Number.isFinite(at));
  if (named.length === 0) return null;
  let newest = named[0];
  for (const next of named.slice(1)) {
    const isNextWins = next.at > newest.at || (next.at === newest.at && next.pr.number > newest.pr.number);
    if (isNextWins) newest = next;
  }
  return newest;
}

/**
 * The ledger events: one per incident (`recordFailures` skips a (key, ref) already logged, and the ref names the row AND the merge, so one episode is one line).
 * @param incidents the incidents of one reading
 */
export function mergedRowOpenEvents(incidents: MergedRowOpenIncident[]): FailureEvent[] {
  return incidents.map(({ ref }) => ({ classKey: ROW_NOT_FINISHABLE, ref }));
}

const FIRST_REFS = 3;

/**
 * What the daily pass prints: the count and the first three refs (`null` is a read nobody could make, which says `unknown` and never 0).
 * @param incidents the incidents of one reading, or `null` when none could be read
 */
export function mergedRowOpenSummary(incidents: MergedRowOpenIncident[] | null | undefined): MergedRowOpenSummary | null {
  if (incidents === null || incidents === undefined) return null;
  return { count: incidents.length, first: incidents.slice(0, FIRST_REFS).map(({ ref }) => ref) };
}
