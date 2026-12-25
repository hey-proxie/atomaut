import type { createFakeCodeHost } from "../plugins/fakes/code-host.ts";

/** One open row. `repo` is the tracker repository it lives in, so `#7` in two trackers are two rows. `claimedBranch` is the claim record's `Claimed-branch:` (`null` for a row nobody claimed, or whose record could not be read). */
export type OpenRow = { repo: string, number: number, labels: string[], claimedBranch?: string | null };

/** A pull request, open or merged, in the repository `repo`: a bare `#7` in its body is THAT repository's row 7. `mergedAt` is absent for an open one. */
export type NamingPr = { repo: string, number: number, body?: string | null, headRefName?: string | null, mergedAt?: string | null };

/** One open row whose deliverable pull request merged past the row's figure, with the merge that decides it. */
export type MergedRowOpenIncident = { row: OpenRow, pr: NamingPr, openMinutes: number, ref: string };

/** A row a pull request names, by its repository (`null` when the reference is bare) and its number. */
export type RowRef = { repo: string | null, number: number };

/** A row identified by its repository and number. */
export type RowKey = { repo: string, number: number };

/** A pull request read for its named rows: the pull request and the keys of the rows its body names. */
export type ReadPr = { pr: NamingPr, keys: Set<string> };

/** The inputs of {@link mergedRowOpenIncidents}. */
export type MergedRowOpenInput = { rows: OpenRow[], mergedPrs: NamingPr[], openPrs?: NamingPr[], now: number };

/** The inputs of the search for the newest merge that names a row. */
export type LatestMergeInput = { merged: ReadPr[], row: OpenRow };

/** A merged pull request that names a row, with the time it merged. */
export type NamedMerge = { pr: NamingPr, at: number };

/** The count and first refs of a merged-row-open reading, as the daily pass prints them. */
export type MergedRowOpenSummary = { count: number, first: string[] };

/** A row of the tracker as the test code host fixture holds it. */
export type TrackerRow = { number: number; labels: string[]; comments?: string[] };

/** A code repository's pull request as the test code host fixture holds it. */
export type CodePull = { number: number; body: string; headRefName: string; mergedAt?: string };

/** The fixture settings of the test code host. */
export type CodeHostOptions = { refuse?: string; mergedIn?: string; trackerRows?: TrackerRow[]; mergedPrs?: CodePull[]; openPrs?: Record<string, CodePull[]> };

/** The rows world of the test code host, read out of the wrapped host. */
export type CodeHostWorld = { rowsWorld: ReturnType<typeof createFakeCodeHost>["rowsWorld"] };
