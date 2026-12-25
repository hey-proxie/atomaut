/**
 * The retro's GitHub reads of merged pull requests and open rows: the merged walk above its marks, the rows left open, the claimed rows and the inert options.
 */
import { attempt } from "../lib/attempt.ts";
import { CLAIM_LABEL, CLAIM_RECORD_MARKER } from "../claims/claim-labels.ts";
import { lookupConsumerFile } from "../closes-mismatch-check.ts";
import { inertOptionIncidents } from "../failures/inert-option-incident.ts";
import type { InertOptionReading, MergedOptionPr } from "../failures/inert-option-incident.types.ts";
import { mergedRowOpenIncidents } from "../failures/merged-row-open-incident.ts";
import type { MergedRowOpenIncident, NamingPr, OpenRow } from "../failures/merged-row-open-incident.types.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { rows } from "../plugins/rows.ts";
import { readRowsByLabel } from "../ticket-port/rows-by-label.ts";
import { asListJson, readMergedPullRequests, readRowsSince, sincePageSize, type SinceRead, WindowCutShort } from "../ticket-port/rows-since.ts";
import { admitItem, freshRetroReads, ghJson, type RetroReads, runThrough, tallied, WINDOW_MS } from "./retro-read-seams.ts";

/**
 * The most merged PRs one repository's read may return. `gh` pages through them to reach it; the old read stopped at 200, which a multi-repository count
 * reaches in a day. A read that returns this many may have stopped short, so it is `unknown` and never a count that is quietly too low.
 */
export const MERGED_READ_LIMIT = 1000;

/** What a merged-list read says when the window did not fit {@link MERGED_READ_LIMIT}: the rows past it were not seen, so the count is `unknown` and `limitHit` says why. */
export const MERGED_LIMIT_HIT = "limit-hit";

/**
 * Every population repository's merged list since `since`. `prs` is `null` for one that could not be read, and `limitHit` says why when it was the limit.
 * @param args the population, the window and the reader
 * @param args.declaration the project's declaration, whose repositories are read
 * @param args.since the window's start, in ms
 * @param args.readPrs reads one repository's merged pull requests since a time
 */
export function readMerged({ declaration, since, readPrs = (repo, from) => readMergedSince(repo, from) }: { declaration: Parameters<typeof mergedPopulation>[0]; since: number; readPrs?: (repo: string, since: number) => any[] | null | typeof MERGED_LIMIT_HIT; }): { repo: string; prs: any[] | null; limitHit: boolean; }[] {
  return mergedPopulation(declaration).map((repo) => {
    const read = readPrs(repo, since);
    const limitHit = read === MERGED_LIMIT_HIT || (read !== null && read.length >= MERGED_READ_LIMIT);
    return { repo, prs: limitHit ? null : (read as any[] | null), limitHit };
  });
}

/**
 * THE REPOSITORIES WHOSE MERGES ARE COUNTED: the project's primary plus every `dora` entry, the primary first and once (#3593). The primary leads because the
 * count before this change was its alone, and its entry is that old figure.
 * @param declaration @returns {string[]}
 * @param declaration.repo the string
 * @param declaration.dora THE REPOSITORIES WHOSE MERGES ARE COUNTED: the project's primary plus every `dora` entry, the primary first and once (#3593).
 */
export function mergedPopulation({ repo, dora }: { repo: string; dora: { repo: string; }[]; }): string[] {
  return [...new Set([repo, ...dora.map((entry) => entry.repo)])];
}

/**
 * One repository's merged pull requests since `since`, as the connection gives them (#5076: `pr list -R repo --search merged:>=` was a GitHub SEARCH). `-R` NAMED the repository
 * because a read with none answers for the working directory's alone; the connection names it in its variables. {@link MERGED_LIMIT_HIT} for a window of more than the limit.
 * Any failure other than a window cut short is `null`, which the report reads as unknown: a refused read, or a payload that is not a connection.
 * @param repo the repository whose merged pull requests are read
 * @param since the window's start, in ms
 * @param read the seam: parsed JSON, `null` when refused
 */
export function readMergedSince(repo: string, since: number, read: (args: string[]) => any = ghJson): any[] | null | typeof MERGED_LIMIT_HIT {
  try {
    return readMergedPullRequests({ repo, select: "number createdAt", run: runThrough(read), window: { since: new Date(since).toISOString(), maxPages: MERGED_READ_LIMIT / sincePageSize() } }) as any[];
  } catch (error) {
    return error instanceof WindowCutShort ? MERGED_LIMIT_HIT : null;
  }
}

/** How far back the merged pull requests are read (#4769): wider than the report's 24 hours, because a merge is not yet an incident when the pass that sees it first runs. */
export const MERGED_ROW_OPEN_LOOKBACK_MS = 7 * WINDOW_MS;
/** One list's ceiling: a list this long may have stopped short, so it is a refused read and never a count quietly too low (as `MERGED_READ_LIMIT`). */
const LIST_LIMIT = 1000;
const CLAIMED_BRANCH = /^Claimed-branch:\s*(.+)$/m;

/** @param ask a list read of the code host's rows @returns {any[] | null} `null` for a refused list, a list at its ceiling included */
const listRead = (ask: () => any[]): any[] | null => {
  try {
    const list = ask();
    return list.length >= LIST_LIMIT ? null : list;
  } catch {
    return null;
  }
};

/** An open row of one tracker. `claimedAt` is present only on a row carrying the claim label (#4957): the newest claim record's own time, `null` when it could not be dated. */
export type TrackerRow = OpenRow & { claimedAt?: number | null; };

/** The GraphQL selection each merged-pull-request reader asks for: the naming read's (`readMergedRowOpen`) and the inert-option read's (`readInertOptions`: the files whose acceptance it reads, the commit they are read at, and the body it reads the switch row of). */
const NAMING_SELECT = "number body headRefName";
const INERT_SELECT = "number body mergeCommit{oid} files(first:100){nodes{path}}";

/**
 * THE LIVE READ OF THE ROWS LEFT OPEN AFTER THEIR DELIVERABLE MERGED (#4769): every declared tracker's open rows against every declared code repository's merged and open
 * pull requests. `null` when ANY of those lists was refused (`unknown` in the report, never 0): a repository that could not be listed is a deliverable nobody could see.
 * The pure decision is `merged-row-open-incident.ts`'s. `read` is the seam (`ghJson` by default).
 * @param args the inputs of the read
 * @param args.now the moment, in ms
 * @param args.declaration the project's declaration: its trackers and code repositories
 * @param args.read the seam: parsed JSON, `null` when refused
 * @param args.memory this tick's memory of the merged reads
 */
export function readMergedRowOpen({ now, declaration = homeProjectDeclaration(), read = ghJson, memory = freshRetroReads() }: { now: number; declaration?: ReturnType<typeof homeProjectDeclaration>; read?: (args: string[]) => any[] | null; memory?: RetroReads; }): MergedRowOpenIncident[] | null {
  const rowLists = declaration.tracker.map(({ repo }) => readOpenRows({ repo, read }));
  const prLists = declaration.code.map(({ repo }) => readNamingPrs({ repo, since: now - MERGED_ROW_OPEN_LOOKBACK_MS, read, memory }));
  if (rowLists.includes(null) || prLists.includes(null)) return null;
  const prs = prLists as NonNullable<ReturnType<typeof readNamingPrs>>[];
  return mergedRowOpenIncidents({ rows: (rowLists as OpenRow[][]).flat(), mergedPrs: prs.flatMap((p) => p.merged), openPrs: prs.flatMap((p) => p.open), now });
}

/**
 * One code repository's merged (since the look-back) and open pull requests, tagged with the repository. `null` when either list was refused.
 * THE MERGED SELECT IS `number body headRefName`: the one caller that reads it (`readMergedRowOpen`) reads the body and the branch, and no field else (#1081).
 * `readIdleClaimedHours` reads the open list only, for its labels, so the merged list is read for its refusal and nothing else.
 * @param args the repository and the reads of it
 * @param args.repo the code repository, as `owner/name`
 * @param args.since the start of the merged window, in ms
 * @param args.read the seam: parsed JSON, `null` when refused
 * @param args.memory this tick's memory of the merged reads
 */
export function readNamingPrs({ repo, since, read, memory }: { repo: string; since: number; read: (args: string[]) => any[] | null; memory: RetroReads; }): { merged: NamingPr[]; open: (NamingPr & { labels?: any[]; })[]; } | null {
  if (!admitItem(memory)) return null;
  const merged = readMergedPrs({ repo, since, read, select: NAMING_SELECT, memory });
  const open = listRead(() => rows().openPullsNamingRowsOf({ repo, limit: LIST_LIMIT, run: runThrough(read) }));
  if (merged === null || open === null) return null;
  return { merged: merged.map((pr) => ({ ...pr, repo })), open: open.map((pr) => ({ ...pr, repo })) };
}

/**
 * One code repository's pull requests merged since `since`, with the fields `select` asks, WALKED ONLY ABOVE ITS MARK when there is one (agent-org#1081). The rows
 * a walk reads are merged into the mark's rows by number, so a row the walk saw again replaces its old self. A mark that is missing, unusable, or whose walk was longer than
 * its pages is read IN FULL, and the repository is named in `fullReads`. `null` when refused: then the mark does not move. A window the pages did not hold is `null` too, which the report reads as `unknown`.
 * @param args the repository and the fields to read
 * @param args.repo the code repository
 * @param args.since the start of the merged window, in ms
 * @param args.read the seam: parsed JSON, `null` when refused
 * @param args.select the GraphQL fields each merged pull request is read with
 * @param args.memory this tick's memory of the merged reads
 */
function readMergedPrs({ repo, since, read, select, memory }: { repo: string; since: number; read: (args: string[]) => any[] | null; select: string; memory: RetroReads; }): any[] | null {
  const key = `${repo}|${select}`;
  memory.used.add(key);
  const walk = (from: string) => readMergedUpdatedSince({ repo, select, run: runThrough(read), since: from, maxPages: LIST_LIMIT / sincePageSize() });
  const mark = usableMark(memory.marks[key]);
  const merged = attempt(() => walkMergedPrs({ repo, since, key, walk, memory }, mark));
  return merged.ok ? merged.value : null;
}

/** One repository's walk of its merged pull requests: `key` names its mark in `memory`, and `walk` reads the rows updated at or after a time. */
type MergedWalk = { repo: string; since: number; key: string; walk: (from: string) => Record<string, unknown>[]; memory: RetroReads; };

function walkMergedPrs(walking: MergedWalk, mark: RetroReads["marks"][string] | null): any[] | null {
  const { since, key, memory } = walking;
  if (mark !== null && memory.walked.has(key)) return mergedAtOrAfter(mark.rows, since);
  const { base, fresh } = readAboveMark(walking, mark);
  const byNumber = new Map([...base, ...fresh].map((row) => [row.number, row]));
  const kept = mergedAtOrAfter([...byNumber.values()], since);
  if (kept.length >= LIST_LIMIT) return null;
  holdWalkedMark(walking, { rows: kept, fresh, previous: mark?.updatedAt });
  return kept;
}

function usableMark(mark: RetroReads["marks"][string] | undefined): RetroReads["marks"][string] | null {
  const usable = mark !== undefined && Number.isFinite(Date.parse(mark.updatedAt)) && Array.isArray(mark.rows);
  return usable ? mark : null;
}

function mergedAtOrAfter(merged: Record<string, unknown>[], since: number): Record<string, unknown>[] {
  return merged.filter((row) => Date.parse(String(row.mergedAt)) >= since);
}

/**
 * The rows `walk` reads above `mark`, beside the mark's own. With no mark, or a walk above it longer than its pages, everything since `since` is read
 * and `repo` is named in `memory`'s full reads.
 */
function readAboveMark({ repo, since, walk, memory }: MergedWalk, mark: RetroReads["marks"][string] | null): { base: Record<string, unknown>[]; fresh: Record<string, unknown>[]; } {
  if (mark !== null) {
    const above = attempt(() => walk(mark.updatedAt));
    if (above.ok) return { base: mark.rows, fresh: above.value };
  }
  memory.fullReads.push(repo);
  return { base: [], fresh: walk(new Date(since).toISOString()) };
}

/**
 * Holds a walked mark in `memory`, and calls `keep` so a cut gate keeps this mark for the next tick (agent-org#1089).
 * @param walking the repository's walk
 * @param walking.since the window's start, in ms
 * @param walking.key the mark's key, `repo|select`
 * @param walking.memory this tick's memory of the reads
 * @param walked the rows the walk kept, and the mark they are held under
 * @param walked.rows the merged rows kept since the window's start
 * @param walked.fresh the rows the walk read above the mark
 * @param walked.previous the mark's previous newest update, when there was a mark
 */
function holdWalkedMark({ since, key, memory }: MergedWalk, { rows: kept, fresh, previous }: { rows: Record<string, unknown>[]; fresh: Record<string, unknown>[]; previous?: string; }): void {
  const newest = fresh.reduce((max, row) => (String(row.updatedAt) > max ? String(row.updatedAt) : max), "");
  memory.holdMark(key, { updatedAt: newest || (previous ?? new Date(since).toISOString()), rows: kept });
  memory.walked.add(key);
  memory.keep?.();
}

/**
 * The pull requests MERGED and UPDATED at or after `since`, newest update first, in `gh pr list --json` shape, with NO merge-time filter (agent-org#1081). A merged row
 * is updated when it merges, and again when its body or comments change, so a caller that keeps the rows it has and walks only the pages above its mark (the newest
 * `updatedAt` it saw) reads what changed, and a body edited after the merge is among those rows. The caller keeps the rows whose own time it means (`mergedAt`).
 * A window longer than `maxPages` THROWS, as `readRowsSince` does: the caller reads in full instead.
 * A connection read, not `gh pr list --search merged:>=`, because that flag is a GitHub search.
 * @param args the repository and the fields to read
 * @param args.repo the code repository
 * @param args.select the GraphQL fields each row is read with
 * @param args.run the seam that runs the list and answers parsed JSON
 * @param args.since the time the rows are updated at or after, as ISO text
 * @param args.maxPages the most pages one read may take, when it has a limit
 */
function readMergedUpdatedSince({ repo, select, run, since, maxPages }: { repo: string; select: string; run: Parameters<typeof readRowsSince>[0]["run"]; since: string; maxPages?: number; }): Record<string, unknown>[] {
  const ask: SinceRead = { kind: "pullRequests", states: ["MERGED"], orderBy: "UPDATED_AT", repo, select: `${select} mergedAt`, since, ...(maxPages === undefined ? {} : { maxPages }) };
  return readRowsSince({ ask, run }).map(asListJson);
}

/**
 * One tracker's open rows, each with its claim record's branch (and, for a claimed one, its claim's time). `null` when either list was refused.
 * @param args the tracker and the seam
 * @param args.repo the tracker's repository
 * @param args.read the seam: parsed JSON, `null` when refused
 */
export function readOpenRows({ repo, read }: { repo: string; read: (args: string[]) => any[] | null; }): TrackerRow[] | null {
  const open = listRead(() => rows().openRowLabelsOf({ repo, limit: LIST_LIMIT, run: runThrough(read) }));
  const claimed = readClaimedWithComments({ repo, read });
  if (open === null || claimed === null) return null;
  const claims = new Map<number, any[]>(claimed.map((row) => [row.number, row.comments ?? []]));
  return open.map((row) => ({ repo, number: row.number, labels: (row.labels ?? []).map((label: any) => (typeof label === "string" ? label : label?.name)),
    claimedBranch: claims.has(row.number) ? claimedBranchOf(claims.get(row.number)!) : null,
    ...(claims.has(row.number) ? { claimedAt: claimedAtOf(claims.get(row.number)!) } : {}) }));
}

/**
 * The branch the NEWEST claim-record comment names, or `null`: a row's record is re-written by a re-claim and the last one is who holds it.
 * @param comments the row's comments, each with its body
 */
function claimedBranchOf(comments: { body?: string }[]): string | null {
  const bodies = comments.map((comment) => comment.body ?? "").filter((body) => body.includes(CLAIM_RECORD_MARKER));
  return bodies.reduce<string | null>((branch, body) => CLAIMED_BRANCH.exec(body)?.[1].trim() ?? branch, null);
}

/**
 * One tracker's open rows carrying the claim label, each with its comments (the claim record is one): `repository.issues(labels:)`, a connection, because `--label` was sent
 * as a GitHub SEARCH (#5076). `null` when refused or when the list may be cut short, as {@link listRead} says.
 * @param args the tracker and the seam
 * @param args.repo the tracker's repository
 * @param args.read the seam: parsed JSON, `null` when refused
 */
function readClaimedWithComments({ repo, read }: { repo: string; read: (args: string[]) => any; }): any[] | null {
  try {
    const rows = readRowsByLabel({ label: CLAIM_LABEL, state: "OPEN", repo, select: "number comments(first:100){nodes{body createdAt}}", run: runThrough(read) });
    return rows.length >= LIST_LIMIT ? null : rows.map(asListJson);
  } catch {
    return null;
  }
}

/** The path a pull request ADDED under `.acceptance/` (ADR 0044): the file CI reads, so a later body edit cannot change what it declared. */
const ACCEPTANCE_FILE = /^\.acceptance\/[A-Za-z0-9_.~-]+\.md$/;
const COMMIT_OID = /^[0-9a-f]{40}$/;

/**
 * THE LIVE READ OF THE OPTIONS A MERGED PULL REQUEST DECLARED AS A CONSUMER'S TO SET (agent-org#839): every declared code repository's merged pull requests of the look-back, each with the
 * text of the `.acceptance/` file it touched, against the consumer's file on its default branch. `null` when a list was refused (`unknown`, never 0). A pull request whose acceptance file
 * could not be read carries `acceptanceText: null`, which the leaf reports as unknown. The pure decision is `inert-option-incident.ts`'s. `read`, `readFile` (the consumer's file on its default branch) and `readAcceptance` (the acceptance file at the merge commit) are the seams (`ghJson` and
 * `lookupConsumerFile`, which is the one reader of a file's text the refusal already uses, so this adds no `gh` call site). `recorded` are the refs the ledger already holds.
 * A merged pull request that added no acceptance file declares nothing, which is none and not unknown.
 * @param args the inputs of the read
 * @param args.now the moment, in ms
 * @param args.declaration the project's declaration: its code repositories
 * @param args.read the seam: parsed JSON, `null` when refused
 * @param args.readFile the consumer's file on its default branch, `null` when unread
 * @param args.readAcceptance the acceptance file at the merge commit
 * @param args.recorded the refs the ledger already holds
 * @param args.memory this tick's memory of the reads
 */
export function readInertOptions({ now, declaration = homeProjectDeclaration(), read = ghJson, readFile = lookupConsumerFile, readAcceptance = readFileAt, recorded = [], memory = freshRetroReads() }: {
  now: number; declaration?: ReturnType<typeof homeProjectDeclaration>; read?: (args: string[]) => any[] | null; readFile?: (repo: string, path: string, ref?: string) => string | null; readAcceptance?: typeof readFileAt; recorded?: Iterable<string>; memory?: RetroReads;
}): InertOptionReading | null {
  const lists = declaration.code.map(({ repo }) => ({ repo, merged: readMergedPrs({ repo, since: now - MERGED_ROW_OPEN_LOOKBACK_MS, read, select: INERT_SELECT, memory }) }));
  if (lists.some(({ merged }) => merged === null)) return null;
  const mergedPrs: MergedOptionPr[] = lists.flatMap(({ repo, merged }) => optionPrsOf({ repo, merged: merged as any[], readFile, readAcceptance, memory }));
  return inertOptionIncidents({ mergedPrs, readConsumerFile: readFile, now, recorded });
}

function optionPrsOf({ repo, merged, readFile, readAcceptance, memory }: { repo: string; merged: any[]; readFile: (repo: string, path: string, ref?: string) => string | null; readAcceptance: typeof readFileAt; memory: RetroReads; }): MergedOptionPr[] {
  return merged.flatMap((pr): MergedOptionPr[] => {
    const paths: string[] = (pr.files ?? []).map((file: any) => String(file?.path)).filter((path: string) => ACCEPTANCE_FILE.test(path));
    if (paths.length === 0) return [];
    const texts = paths.map((path) => acceptanceOf({ repo, path, oid: pr.mergeCommit?.oid, readFile, readAcceptance, memory }));
    return [{ repo, number: pr.number, mergedAt: pr.mergedAt, body: pr.body, acceptanceText: texts.includes(null) ? null : texts.join("\n") }];
  });
}


/**
 * One file AS THE MERGE LEFT IT: the contents API at the merge commit, so a later pull request that edits or deletes the acceptance file cannot change what an earlier one declared
 * (agent-org#938 review). It is `lookupConsumerFile`'s optional `ref`, so it adds no `gh` call site. `null` when the commit is absent or malformed, or the file could not be read.
 * @param args the repository, the file and the merge commit
 * @param args.repo the code repository
 * @param args.path the file's path
 * @param args.oid the merge commit's object id, checked before it is used
 * @param args.readFile the seam that reads a file at a ref
 */
function readFileAt({ repo, path, oid, readFile }: { repo: string; path: string; oid: unknown; readFile: (repo: string, path: string, ref?: string) => string | null; }): string | null {
  return typeof oid === "string" && COMMIT_OID.test(oid) ? tallied("contents", () => readFile(repo, path, oid)) : null;
}

/**
 * ONE acceptance file of a merged pull request, from the memory when this merge commit's text is kept (agent-org#1081). A text is kept only when it was read, never a
 * refusal, so an unreadable file is read again next tick. The key is the merge commit, so a later pull request cannot change what is kept.
 * A text the memory holds costs no budget; a read past the budget is `unknown`. It is kept as it is read, so a gate cut before the next file keeps this one.
 * @param args the pull request's acceptance file and its merge commit
 * @param args.repo the code repository
 * @param args.path the acceptance file's path
 * @param args.oid the merge commit, which keys the kept text
 * @param args.readFile the seam that reads a file at a ref
 * @param args.readAcceptance the reader of the acceptance file at its merge commit
 * @param args.memory this tick's memory of the reads
 */
function acceptanceOf({ repo, path, oid, readFile, readAcceptance, memory }: { repo: string; path: string; oid: unknown; readFile: (repo: string, path: string, ref?: string) => string | null; readAcceptance: typeof readFileAt; memory: RetroReads; }): string | null {
  const key = `${repo}|${path}|${String(oid)}`;
  memory.used.add(key);
  const cached = memory.contents[key];
  if (!admitItem(memory, { cached: cached !== undefined })) return null;
  if (cached !== undefined) return cached;
  const text = readAcceptance({ repo, path, oid, readFile });
  if (text !== null) holdAcceptance(memory, key, text);
  return text;
}

function holdAcceptance(memory: RetroReads, key: string, text: string): void {
  memory.holdText(key, text);
  memory.keep?.();
}

/**
 * The newest claim record's own time, or `null`: the clock of the claim a row's holder began (`claimedBranchOf`'s reading of the same comments).
 * @param comments the row's comments, each with its body and creation time
 */
function claimedAtOf(comments: { body?: string; createdAt?: string; }[]): number | null {
  const at = comments.filter((c) => (c.body ?? "").includes(CLAIM_RECORD_MARKER)).map((c) => Date.parse(String(c.createdAt))).filter(Number.isFinite);
  return at.length === 0 ? null : Math.max(...at);
}
