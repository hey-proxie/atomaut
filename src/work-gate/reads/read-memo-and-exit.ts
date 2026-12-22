import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { stateEntryPath } from "../../host-config.ts";
import { partitionUnchanged, seenOf } from "../../gh-conditional.ts";
import { narrowedPrList, readPrList } from "../../pr-list-memory.ts";
import { readTickScopes } from "../../tick-scopes.ts";
import { pullViewArgs } from "../../ticket-port/conditional-reads.ts";
import { rows } from "../../plugins/rows.ts";
import { attempt } from "../../lib/attempt.ts";
import {
  OPEN_PRS_FIRST_PAGE, pageFilesOf, prFields, readPagedFilesCache, rememberOpenPrs, repoNow,
  viewPr,
} from "./read-memo-and-exit-m1.ts";
import type { ConditionalReads } from "./read-memo-and-exit-m1.ts";
import { KEPT_ANSWERS_MAX_AGE_MS, KEPT_READ_MAX_AGE_MS, MAX_UNCHANGED_SECONDS, OPEN_PRS_LIMIT, OPEN_PRS_MEMORY, OPEN_ROWS_LIMIT, PAGED_FILES_CACHE, PAGED_FILES_KEPT, PR_LIST_POINTS, TICK_SCOPES_ENV, ambientRuns, conditionalFor, defaultRun, openPrsArgs, restPages, restReads, standsForGh, withChecksPending } from "./read-memo-and-exit-m2.ts";
import type { ScopesReadPr } from "./read-memo-and-exit-m2.ts";
export { BATCH_MAX_CALLS, BATCH_OUTER_GRACE_MS, DRAIN_MARKER, KEPT_ANSWERS_MAX_AGE_MS, KEPT_READ_MAX_AGE_MS, MAX_UNCHANGED_SECONDS, OPEN_PRS_LIMIT, OPEN_ROWS_LIMIT, READ_MEMO_MAX_BYTES, TICK_SCOPES_ENV, capturingStderr, conditionalFor, defaultRun, defaultSpawn, draining, forgetReads, holdReadMemo, holdTickBudget, readMemoReading, readOnlyGh, readWithFirstWaveTogether, releaseBehindNow, releaseReadMemo, runBatch, standingFor, useConditionalSource, withChecksPending } from "./read-memo-and-exit-m2.ts";
export { EXIT, GH_READS, GH_READ_TIMEOUT_MS, GIT_READS, OPEN_PRS_FIRST_PAGE, ghAskWithin, ghCallName, ghWithin, inRepo, isGateProcess, readMemo, repoNow } from "./read-memo-and-exit-m1.ts";
export type { ConditionalReads } from "./read-memo-and-exit-m1.ts";

export const isGhRun = (run: object): boolean => standsForGh.has(run);

export const isAmbientRun = (run: object): boolean => ambientRuns.has(run);

/**
 * Open PRs with everything the draft lane needs: ONE call, and a second only for a list that filled its first page (`OPEN_PRS_FIRST_PAGE`).
 *
 * `null` MEANS REFUSED, NEVER EMPTY -- `queueReport`'s rule (#1286), and for its reason: a refused `gh`
 * exits non-zero with empty stdout, so a reader that returns `[]` for it reports "nothing is queued" and
 * the org acts on it. Every caller below must keep the two apart. A refused SECOND read is `null` too: the first page alone is a list that may
 * be cut, which is the one answer a caller cannot tell from a whole one.
 */
export function readPrs(run: (args: string[]) => string = defaultRun, conditional: ConditionalReads | null = isGhRun(run) ? conditionalFor(undefined) : null, { home = isAmbientRun(run), tickScopesPath = process.env[TICK_SCOPES_ENV], memoryPath, nowMs = Date.now() }: { home?: boolean; tickScopesPath?: string; memoryPath?: string; nowMs?: number; } = {}): any[] | null {
  const scopes = home && tickScopesPath !== undefined ? readTickScopes(tickScopesPath) : null;
  return readPrsWithScopes({ run, conditional, scopes, memoryPath, nowMs });
}

/**
 * THE READ WITH THE TICK'S SCOPES IN HAND: the whole list when the host declaration names no readable scopes, else the narrowed list when the declaration's
 * scopes narrow it, and the whole list read, said and remembered when they do not.
 *
 * `memoryFile` is resolved here and not as a default: poll mode never asks the host declaration for a path, so one it cannot read changes nothing there.
 * A repository with NO open pull requests is never remembered (below), so its list reads whole every tick and its old entry ages for as long as it stays empty: the line would
 * repeat each tick about a state that is not a fault (2026-10-13: one repository was empty for 2 h 20 min, 60 ticks). Said only when there was something to patch, or a list that was not empty.
 * An EMPTY list is never remembered: the first-wave rehearsal answers every call `[]`, and a remembered `[]` would be served as the repository's list (every pull request but the named ones
 * gone). A repository with no open pull requests reads whole each tick, which is one cheap call.
 * @param pr how `gh` is run, the conditional reader, the tick's scopes, the memory file's path and the clock
 */
function readPrsWithScopes(pr: ScopesReadPr): any[] | null {
  if (pr.scopes === null) return readPrsWhole(pr.run, pr.conditional);
  const memoryFile = pr.memoryPath ?? stateEntryPath(OPEN_PRS_MEMORY);
  const repo = repoNow();
  const memory = readPrList({ path: memoryFile, repo, nowMs: pr.nowMs, maxAgeMs: MAX_UNCHANGED_SECONDS * 1000 });
  const narrowed = narrowedPrList({ repo, memory, scopes: pr.scopes, view: (number) => JSON.parse(pr.run(pullViewArgs(number, `${prFields()},state`))) });
  if (narrowed.mode === "narrowed") {
    rememberOpenPrs({ memoryPath: memoryFile, repo, prs: narrowed.prs, readAtMs: narrowed.readAtMs });
    return withPagedFiles(narrowed.prs, { run: pr.run });
  }
  const whole = readPrsWhole(pr.run, pr.conditional);
  if (whole === null || whole.length > 0) process.stderr.write(`work-gate: the open list is read whole (${narrowed.reason}: ${narrowed.detail})\n`);
  if (whole !== null && whole.length > 0) rememberOpenPrs({ memoryPath: memoryFile, repo, prs: whole, readAtMs: pr.nowMs });
  return whole;
}

/** The open list read whole: through the conditional reader when it is on, and as `readPrsAsListed` asks it when it is not or it fell back. `null` when refused. */
function readPrsWhole(run: (args: string[]) => string, conditional: ConditionalReads | null): any[] | null {
  const answered = conditional === null ? undefined : conditionalPrs({ run, conditional });
  return answered === undefined ? readPrsAsListed(run) : answered;
}

/** `readPrs` as the gate has always asked it, and what every fallback of the conditional read is: the flag off, a REST read that failed, a list that may be cut. */
function readPrsAsListed(run: (args: string[]) => string): any[] | null {
  try {
    const first = JSON.parse(run(openPrsArgs(OPEN_PRS_FIRST_PAGE)));
    const parsed = Array.isArray(first) && first.length >= OPEN_PRS_FIRST_PAGE ? JSON.parse(run(openPrsArgs(OPEN_PRS_LIMIT))) : first;
    return Array.isArray(parsed) ? withPagedFiles(parsed, { run }) : null;
  } catch {
    return null;
  }
}

export const restReadsOfTick = () => ({ ...restReads });

const REST_PAGE = 100;

const listPoints = (count: number) => (count > OPEN_PRS_FIRST_PAGE ? PR_LIST_POINTS.full : PR_LIST_POINTS.firstPage);

const KEPT_READS_FILE = "kept-reads.json";
type KeptPr = { readAt: number; pr: any; };
type KeptRepo = { prs?: Record<string, KeptPr>; rows?: { signature: string; readAt: number; rows: any[]; }; answers?: { signature: string; readAt: number; rows: any[]; }; };

const said = (cause: unknown) => String((cause as { message?: string; })?.message ?? cause).split("\n")[0];

type Listed = { number: number; headRefOid: string; updatedAt: string; };

/** `true` when a kept detail can no longer be trusted: a check still running, or old enough that nothing but time could have changed it. */
const stillMoving = (kept: KeptPr, now: number): boolean => now - kept.readAt >= KEPT_READ_MAX_AGE_MS || withChecksPending([kept.pr])[0].checksPending;

const isDetailOf = (kept: KeptPr | undefined): kept is KeptPr =>
  kept !== undefined && typeof kept.pr?.number === "number" && typeof kept.pr.headRefOid === "string" && typeof kept.pr.updatedAt === "string" && Number.isFinite(kept.readAt);

/**
 * The open pull requests, asked of GraphQL only for those that CHANGED. `undefined` is "could not, ask as always"; `null` is REFUSED, never empty (#1286).
 * Reading the changed ones one by one costs a point each, so a list that would cost no more than that is read whole (`listPoints`): below twenty open
 * pull requests that is any change at all, and the saving is the tick on which NOTHING changed.
 */
function conditionalPrs({ run, conditional }: { run: (args: string[]) => string; conditional: ConditionalReads; }): any[] | null | undefined {
  try {
    const listed = listOpenPrs(conditional);
    if (listed === null) return undefined;
    return listed.length === 0 ? [] : keptOrAsked({ run, conditional, listed });
  } catch (cause) {
    process.stderr.write(`NOTE: the conditional read of ${conditional.repo}'s pull requests failed (${said(cause)}); read as the gate always has\n`);
    return undefined;
  }
}

/** The open pull requests' head and `updatedAt`, from ONE REST page; `null` when the page is full, which may be a cut one. */
function listOpenPrs(conditional: ConditionalReads): Listed[] | null {
  let listed: Listed[] = [];
  restPages(conditional, (get) => {
    listed = get(`repos/${conditional.repo}/pulls?state=open&per_page=${REST_PAGE}`, (body) => {
      if (!Array.isArray(body)) throw new Error("the pull request list was not a list");
      return body.map((pr) => ({ number: pr.number, headRefOid: pr.head.sha, updatedAt: pr.updated_at }));
    });
  });
  return listed.length >= OPEN_PRS_LIMIT ? null : listed;
}

function keptOrAsked({ run, conditional, listed }: { run: (args: string[]) => string; conditional: ConditionalReads; listed: Listed[]; }): any[] | null {
  const { dir, now, repo } = conditional;
  const all = readKept(dir);
  const held = Object.fromEntries(Object.entries(all[repo]?.prs ?? {}).filter(([, kept]) => isDetailOf(kept)));
  const { reread, unchanged } = partitionUnchanged(listed, seenOf(Object.values(held).map((kept) => kept.pr)));
  const mustRead = new Set([...reread, ...unchanged.filter((pr) => stillMoving(held[pr.number], now))].map((pr) => pr.number));
  if (mustRead.size >= listPoints(listed.length)) return readWholeAndKeep({ run, conditional, all });
  const fresh = new Map<number, any>();
  for (const number of mustRead) fresh.set(number, viewPr(number, run));
  // Every view was asked, so a rehearsal has named them all for the batch; an answer that was a stand-in has no value to keep or to return.
  if ([...fresh.values()].includes(null)) return [];
  const prs = listed.map(({ number }) => fresh.get(number) ?? held[number].pr);
  saveKept(dir, { ...all, [repo]: { ...all[repo], prs: Object.fromEntries(prs.map((pr) => [pr.number, { readAt: fresh.has(pr.number) ? now : held[pr.number].readAt, pr }])) } });
  return withPagedFiles(prs, { run });
}

/** A temporary file and a rename, so a tick killed mid-write leaves the old store and never half of one. */
function saveKept(dir: string, kept: Record<string, KeptRepo>): void {
  const path = join(dir, KEPT_READS_FILE);
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(kept));
  renameSync(`${path}.tmp`, path);
}

/** The kept details. Absent, unreadable or ill-shaped is NONE, said on stderr when it was there: the worst a bad store does is cost the reads it would have saved. */
function readKept(dir: string): Record<string, KeptRepo> {
  const path = join(dir, KEPT_READS_FILE);
  if (!existsSync(path)) return {};
  try {
    const kept = JSON.parse(readFileSync(path, "utf8"));
    return kept !== null && typeof kept === "object" && !Array.isArray(kept) ? kept : {};
  } catch (cause) {
    process.stderr.write(`NOTE: ${path} is unreadable (${said(cause)}); the gate reads as it always has\n`);
    return {};
  }
}

/**
 * The whole list, as always asked, and kept unless it came back EMPTY: it is reached only when the REST listing named pull requests, so an empty answer
 * is a refusal's cousin or the rehearsal's `[]`, and keeping it would erase every detail already held. A partial one is safe to keep, because each kept
 * detail is checked against the listing by number, head and `updatedAt` before it is trusted.
 */
function readWholeAndKeep({ run, conditional: { dir, now, repo }, all }: { run: (args: string[]) => string; conditional: ConditionalReads; all: Record<string, KeptRepo>; }): any[] | null {
  const whole = readPrsAsListed(run);
  if (whole !== null && whole.length > 0) {
    saveKept(dir, { ...all, [repo]: { ...all[repo], prs: Object.fromEntries(whole.map((pr) => [pr.number, { readAt: now, pr }])) } });
  }
  return whole;
}

/**
 * The open rows, kept while the REST listing is the one they were read under. Nothing is asked of GraphQL on a tick where no row moved, and a row that
 * moved has the whole list asked again: `blockedBy` and `subIssuesSummary` are GraphQL's alone, so a changed row cannot be read any narrower.
 */
export function conditionalOpenRows({ run, conditional }: { run: (args: string[]) => string; conditional: ConditionalReads; }): any[] | null {
  const { dir, now, repo } = conditional;
  let listing: ReturnType<typeof listOpenIssues> = null;
  try {
    listing = listOpenIssues(conditional);
  } catch (cause) {
    process.stderr.write(`NOTE: the conditional read of ${repo}'s open rows failed (${said(cause)}); read as the gate always has\n`);
  }
  const all = readKept(dir);
  const kept = all[repo]?.rows;
  const isKeptForListing = listing !== null && kept !== undefined && Array.isArray(kept.rows) && kept.signature === listing.signature && now - kept.readAt < KEPT_READ_MAX_AGE_MS;
  if (isKeptForListing) return kept.rows;
  const rows = readOpenRowsAsListed(run);
  if (listing !== null && rows !== null) {
    const named = new Set(rows.map((row) => row?.number));
    if (listing.numbers.every((number) => named.has(number))) saveKept(dir, { ...all, [repo]: { ...all[repo], rows: { signature: listing.signature, readAt: now, rows } } });
  }
  return rows;
}

/** The open ISSUES' numbers and `updated_at`, read page by page (pull requests, which this list also carries, are left out); `null` when every page was full, which may be a cut one. */
function listOpenIssues(conditional: ConditionalReads): { numbers: number[]; signature: string; } | null {
  const stamps: string[] = [];
  let whole = false;
  restPages(conditional, (get) => {
    for (let page = 1; page <= OPEN_ROWS_LIMIT / REST_PAGE && !whole; page += 1) {
      const answer = get(`repos/${conditional.repo}/issues?state=open&per_page=${REST_PAGE}&page=${page}`, (body) => {
        if (!Array.isArray(body)) throw new Error("the issue list was not a list");
        return { count: body.length, stamps: body.filter((issue) => issue.pull_request === undefined).map((issue) => `${issue.number}@${issue.updated_at}`) };
      });
      stamps.push(...answer.stamps);
      whole = answer.count < REST_PAGE;
    }
  });
  return whole ? { numbers: stamps.map((stamp) => Number(stamp.split("@")[0])), signature: stamps.join(",") } : null;
}

export function keptClosedAnswers(signature: string, read: () => any[] | null, conditional: ConditionalReads | null): any[] | null {
  if (conditional === null) return read();
  const { dir, now, repo } = conditional;
  const kept = readKept(dir)[repo]?.answers;
  const isKeptAnswers = kept !== undefined && Array.isArray(kept.rows) && kept.signature === signature && now - kept.readAt >= 0 && now - kept.readAt < KEPT_ANSWERS_MAX_AGE_MS;
  if (isKeptAnswers) return kept.rows;
  const rows = read();
  if (rows !== null) {
    const all = readKept(dir);
    saveKept(dir, { ...all, [repo]: { ...all[repo], answers: { signature, readAt: now, rows } } });
  }
  return rows;
}

/**
 * #3365: A PULL REQUEST OF MORE THAN 100 FILES IS COMPARED BY ALL OF ITS FILES, NOT DROPPED. `gh pr list --json files` returns the first 100 and
 * never says so; `comparablePrFiles` rightly refuses a list shorter than `changedFiles`, so the gate could not shelve a row against such a PR
 * while the claim and the spawn check (`pagedPrFiles`, `file-overlap-rule.ts`) paged REST and refused it. The release workflow's version PR is
 * 146 files and open nearly all the time: a row naming a `package.json` was offered 30 ticks running and refused at the spawn every time.
 *
 * ONLY a truncated PR is paged, and a complete list costs no call and no disk read. The paged list is cached by PR number + head sha, so a
 * two-minute tick pays the REST pages once per head. A PR whose paging FAILS (or comes back with the wrong count) is returned as it was and
 * still drops out of the comparison, as it did before: the gate fails open and the claim stays the authority. That is said on stderr.
 * NEVER THROWS: a failure here must not turn into a refused `pr list`.
 *
 * `{owner}/{repo}` are `gh api`'s own placeholders, resolved from the `GH_REPO` that `run` is aimed with.
 */
export function withPagedFiles(prs: any[], { run, cachePath = stateEntryPath(PAGED_FILES_CACHE), log = (line) => process.stderr.write(line) }: { run: (args: string[]) => string; cachePath?: string; log?: (line: string) => void; }): any[] {
  const truncated = prs.filter((pr) => Array.isArray(pr?.files) && pr.files.length < Number(pr.changedFiles));
  if (truncated.length === 0) return prs;
  const cache = readPagedFilesCache(cachePath, log);
  let fetched = false;
  const paged = new Map(truncated.map((pr) => {
    const key = typeof pr.headRefOid === "string" ? `${pr.number}@${pr.headRefOid}` : null;
    const cached = key === null ? undefined : cache[key];
    if (Array.isArray(cached) && cached.length === pr.changedFiles) return [pr, cached];
    const files = pageFilesOf(pr, { run, log });
    if (files !== null && key !== null) { cache[key] = files; fetched = true; }
    return [pr, files];
  }));
  if (fetched) writePagedFilesCache(cachePath, cache, log);
  return prs.map((pr) => ((paged.get(pr) ?? null) === null ? pr : { ...pr, files: (paged.get(pr) as string[]).map((path) => ({ path })) }));
}

/** Keeps the newest `PAGED_FILES_KEPT` entries (insertion order), and writes through a rename so a tick reading it never sees half a file. */
function writePagedFilesCache(path: string, cache: Record<string, string[]>, log: (line: string) => void) {
  const written = attempt(() => {
    mkdirSync(dirname(path), { recursive: true });
    const kept = Object.fromEntries(Object.entries(cache).slice(-PAGED_FILES_KEPT));
    const scratch = `${path}.${process.pid}.tmp`;
    writeFileSync(scratch, JSON.stringify(kept));
    renameSync(scratch, path);
  });
  if (!written.ok) log(`work-gate: could not remember the paged file lists in ${path} (${(written.error as Error).message}); the next tick pages again (#3365)\n`);
}

/** `readOpenRows` as the gate has always asked it: ONE `issue list`, whose literal `500` `packaging/work-gate.test.ts` pins. */
export function readOpenRowsAsListed(run: (args: string[]) => string): any[] | null {
  try {
    // ONE READ, SEVERAL CAUSES. `answer-owed` needs the labels and `blocked-without-a-referent` needs
    // `body` and `blockedBy` as well; asking once and filtering twice keeps the unconditional call
    // count where `GH_READS` says it is. #4048: `createdAt` RIDES IT TOO, so `stateLabelFindings` can tell a row being filed from one in no state. #4042: `subIssuesSummary` RIDES THIS READ so the epic causes
    // (`epicRowsOf`) are answered from rows already in hand on every tick, not by a second call.
    // agent-org#1624: an answer that parses but is not a list is a refusal too (the operation throws it), and it was the one `null` here that said nothing (three silent ticks, 2026-10-15/16).
    return rows().openRowsOf({ limit: OPEN_ROWS_LIMIT, fields: "number,title,labels,body,blockedBy,milestone,updatedAt,subIssuesSummary,createdAt", run });
  } catch (cause) {
    // agent-org#1401: the refusal is said WITH gh's reason, so the journal names it; a silent `null` left the 19:35:53Z and 19:55:01Z ticks without one.
    process.stderr.write(`NOTE: the open rows could not be read (${said(cause)}); read as refused\n`);
    return null;
  }
}

