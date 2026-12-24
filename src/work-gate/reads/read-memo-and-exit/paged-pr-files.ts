/** Pages the full file list of a pull request whose list came back truncated, and keeps the paged lists between ticks. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { attempt } from "../../../lib/attempt.ts";
import { stateEntryPath } from "../../../host/host-config.ts";
import { rows } from "../../../plugins/rows.ts";

/** Where a truncated pull request's paged file list is remembered between ticks: each tick is a fresh process, so memory would not outlive one. */
const PAGED_FILES_CACHE = "truncated-pr-files.json";

/** How many paged lists the cache keeps. A version PR's head moves with every push to `main`, so an unbounded file would grow for as long as it lives. */
const PAGED_FILES_KEPT = 20;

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
 * @param prs the open pull requests, each as `gh` listed it
 * @param options the run, the cache file and the log, one field each below
 * @param options.run how `gh` is run
 * @param options.cachePath the file the paged lists are cached in
 * @param options.log writes the notes on what could not be paged, to stderr by default
 */
export function withPagedFiles(prs: any[], { run, cachePath = stateEntryPath(PAGED_FILES_CACHE), log = (line) => process.stderr.write(line) }: { run: (args: string[]) => string; cachePath?: string; log?: (line: string) => void; }): any[] {
  const truncated = prs.filter((pr) => Array.isArray(pr?.files) && pr.files.length < Number(pr.changedFiles));
  if (truncated.length === 0) return prs;
  const cache = readPagedFilesCache(cachePath, log);
  const { paged, stored } = pagedListsOf(truncated, cache, { run, log });
  Object.assign(cache, stored);
  if (Object.keys(stored).length > 0) writePagedFilesCache(cachePath, cache, log);
  return prs.map((pr) => ((paged.get(pr) ?? null) === null ? pr : { ...pr, files: (paged.get(pr) as string[]).map((path) => ({ path })) }));
}

function pagedListsOf(truncated: Parameters<typeof withPagedFiles>[0], cache: Record<string, string[]>, options: Parameters<typeof pageFilesOf>[1]): { paged: Map<unknown, string[] | null>; stored: Record<string, string[]>; } {
  const stored: Record<string, string[]> = {};
  const paged = new Map(truncated.map((pr) => {
    const { files, entry } = pagedListOf(pr, cache, options);
    Object.assign(stored, entry);
    return [pr, files];
  }));
  return { paged, stored };
}

function pagedListOf(pr: Parameters<typeof pageFilesOf>[0], cache: Record<string, string[]>, options: Parameters<typeof pageFilesOf>[1]): { files: string[] | null; entry: Record<string, string[]>; } {
  const key = typeof pr.headRefOid === "string" ? `${pr.number}@${pr.headRefOid}` : null;
  const cached = key === null ? undefined : cache[key];
  if (Array.isArray(cached) && cached.length === pr.changedFiles) return { files: cached, entry: {} };
  const files = pageFilesOf(pr, options);
  return { files, entry: files !== null && key !== null ? { [key]: files } : {} };
}

/**
 * @returns `null` when the pages could not be read whole
 * @param pr the pull request whose files are paged
 * @param options the run and the log, one field each below
 * @param options.run how `gh` is run
 * @param options.log writes the notes on what could not be paged
 */
function pageFilesOf(pr: any, { run, log }: { run: (args: string[]) => string; log: (line: string) => void; }): string[] | null {
  const paged = attempt((): string[] | null => {
    const files = rows().pullFileNamesOf({ number: pr.number, run });
    if (files.length === pr.changedFiles) return files;
    log(`work-gate: #${pr.number} lists ${files.length} files when paged, not the ${pr.changedFiles} it reports -- left out of B4's comparison; the claim still refuses (#3365)\n`);
    return null;
  });
  if (paged.ok) return paged.value;
  log(`work-gate: could not page #${pr.number}'s files past ${pr.files.length} (${String((paged.error as Error).message).split("\n")[0]}) `
    + "-- left out of B4's comparison, so the gate fails open and the claim still refuses (#3365)\n");
  return null;
}

/**
 * @returns an absent file is an empty cache; an unreadable one is said aloud and is too
 * @param path the cache file
 * @param log writes the note when the file cannot be read
 */
function readPagedFilesCache(path: string, log: (line: string) => void): Record<string, string[]> {
  return existsSync(path) ? readCacheFile(path, log) : {};
}

function readCacheFile(path: string, log: (line: string) => void): Record<string, string[]> {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    log(`work-gate: ${path} is unreadable (${(error as Error).message}); paging again (#3365)\n`);
    return {};
  }
}

/**
 * Keeps the newest `PAGED_FILES_KEPT` entries (insertion order), and writes through a rename so a tick reading it never sees half a file.
 * @param path the cache file
 * @param cache the paged lists, by pull request number and head
 * @param log writes the note when the file cannot be written
 */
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
