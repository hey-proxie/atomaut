/**
 * Split out of `src/org-health/sweep-readings.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: FailedJob, FirstError, ReleaseFailureRead, ReleaseRun, ReleaseRuns, askLastMerge, comparerOf, copyDriftReading, judgePair, lastMergeOf, lateSweepReading, linesWithoutCounterpart, newerMerge, readLastMergedAt, readLatestMerge, tryJson, withoutCopyHeader. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { rows } from "../plugins/rows.ts";
import {
  COPY_COMPARED_IN, isInstalledOriginal, type CopyPair,
} from "./board-truth-and-access-readings.ts";
import {
  COPY_HEADER_END, COPY_HEADER_START, MAX_NAMED, MERGED_WINDOW, SIGNALS, clear, type Reading,
  unknown,
} from "./thresholds.ts";
import { readOrNull } from "./overdue-readings.ts";

export function lateSweepReading(late: { name: string; text: string; }[]): Reading {
  const named = late.slice(0, MAX_NAMED).map((lateRepo) => lateRepo.text).join("; ");
  const more = late.length > MAX_NAMED ? `, and ${late.length - MAX_NAMED} more` : "";
  return { signal: SIGNALS.SWEEP_OVERDUE, status: "tripped", firstTrippedAt: null,
    discriminator: `${SIGNALS.SWEEP_OVERDUE}@${late.map((lateRepo) => lateRepo.name).sort().join(",")}`,
    detail: `${late.length} repositor${late.length === 1 ? "y" : "ies"} unread for longer than the sweep plus one tick: ${named}${more}` };
}

/**
 * SIGNAL 6: A DECLARED COPY NO LONGER MATCHES ITS ORIGINAL (#2937). `packages/guards/src/isolation-gate.ts` and
 * `packages/agent-org/src/lib/isolation-gate.ts` were edited identically BY HAND in #2921: a drift waiting to happen unless a question
 * reads it. `pairs` is `null` for a read that could not run; an EMPTY list is stated as unknown too, because a discovery that finds
 * no copy in a tree that holds nineteen has not found a clean tree.
 */
export function copyDriftReading({ pairs }: { pairs: CopyPair[] | null; }): Reading {
  if (pairs === null) return unknown(SIGNALS.COPIES, "the declared copies could not be read");
  if (pairs.length === 0) return unknown(SIGNALS.COPIES, "no declared copy was found, so none was compared");
  const judged = pairs.map((pair) => ({ pair, ...judgePair(pair) }));
  const drifted = judged.filter((j) => j.verdict === "drifted");
  if (drifted.length === 0) {
    const unread = judged.filter((j) => j.verdict === "unknown");
    return unread.length === 0 ? clear(SIGNALS.COPIES)
      : unknown(SIGNALS.COPIES, `${unread.length} declared copy(ies) could not be compared: ${unread[0].pair.copy} (${unread[0].why})`);
  }
  const named = drifted.slice(0, MAX_NAMED).map(({ pair, why }) => `${pair.copy} against ${pair.original}: ${why}`);
  const more = drifted.length > MAX_NAMED ? `, and ${drifted.length - MAX_NAMED} more` : "";
  return { signal: SIGNALS.COPIES, status: "tripped", firstTrippedAt: null,
    discriminator: `${SIGNALS.COPIES}@${drifted.map(({ pair }) => pair.copy).sort().join(",")}`,
    detail: `${drifted.length} declared cop${drifted.length === 1 ? "y" : "ies"} drifted from the original: ${named.join("; ")}${more}` };
}

/**
 * A copy drifts when more of the ORIGINAL'S lines are changed or gone than its OWN HEADER names, or when a header that names NOTHING
 * sits above a copy with lines the original lacks. THE HEADER'S COUNT IS THE ALLOWANCE, which is what lets the pair list be discovered
 * rather than declared a second time -- and its price is stated here: a one-byte change ON a line the header already names is inside
 * the allowance, and so are the copy's own extra lines once the header names any change, because the header counts the original's
 * lines it changed and ONE of them can become several (`changed-packages.ts`'s `REPO` became four lines under "3 NAMED LINES", #2884). `agent-org-outward-edges.test.ts` applies each sanctioned edit exactly and
 * is the exact check; this is the cheap one that runs on every tick.
 */
function judgePair(pair: CopyPair): { verdict: "same" | "drifted" | "unknown"; why: string; } {
  if (pair.originalText === null) return { verdict: "unknown", why: `${pair.original} could not be read` };
  if (isInstalledOriginal(pair.original)) {
    return pair.comparedIn ? { verdict: "same", why: "" }
      : { verdict: "unknown", why: `${pair.original} is installed compiled and no test that is still reading this stem is named by its header, so nothing compares it` };
  }
  const { body, complete } = withoutCopyHeader(pair.copyText);
  if (!complete) return { verdict: "drifted", why: "the copy has no complete header" };
  if (pair.allowedLines === null) return { verdict: "unknown", why: "its header does not say how many lines it changed" };
  const copyLines = body.split("\n");
  const originalLines = pair.originalText.split("\n");
  const extra = linesWithoutCounterpart(copyLines, originalLines);
  const missing = linesWithoutCounterpart(originalLines, copyLines);
  const sameCopy = missing <= pair.allowedLines && (extra === 0 || pair.allowedLines > 0);
  if (sameCopy) return { verdict: "same", why: "" };
  return { verdict: "drifted", why: `${extra} line(s) only in the copy, ${missing} only in the original, and its header names ${pair.allowedLines}` };
}

/** @returns the text with the copy header block removed, wherever it sits */
function withoutCopyHeader(text: string): { body: string; complete: boolean; } {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => COPY_HEADER_START.test(line));
  const end = lines.indexOf(COPY_HEADER_END);
  if (start < 0 || end < start) return { body: text, complete: false };
  return { body: [...lines.slice(0, start), ...lines.slice(end + 1)].join("\n"), complete: true };
}

/**
 * How many lines of `lines` have no counterpart left in `against`, counted as a MULTISET so a moved or duplicated line is not
 * mistaken for an edit and an edit is one line on each side.
 */
function linesWithoutCounterpart(lines: string[], against: string[]): number {
  const left = new Map();
  for (const line of against) left.set(line, (left.get(line) ?? 0) + 1);
  let without = 0;
  for (const line of lines) {
    const available = left.get(line) ?? 0;
    if (available > 0) left.set(line, available - 1);
    else without += 1;
  }
  return without;
}

/**
 * THE TEST A COPY SAYS COMPARES IT, or `null`: the header names it (`COMPARED IN`), the file must be readable in the tool, and it must still
 * name the copy's stem as a key (`"<stem>":`), so a test that stopped probing this copy, or a header naming a file that is gone, is not "compared".
 */
export function comparerOf(read: (path: string) => string, toolRoot: string, copy: string, copyText: string): string | null {
  const lines = copyText.split("\n");
  const named = lines.slice(0, Math.max(lines.indexOf(COPY_HEADER_END), 0)).map((line) => COPY_COMPARED_IN.exec(line)?.[1]).find(Boolean);
  if (named === undefined) return null;
  const stem = copy.split("/").pop()?.replace(/\.[^.]+$/, "");
  const text = readOrNull(read, `${toolRoot}/${named}`);
  return text !== null && text.includes(`"${stem}":`) ? named : null;
}

/**
 * THE LAST MERGE, as epoch ms, or `null`. ONE REST CALL on the core pool: the newest-UPDATED closed PRs, of which the latest
 * `merged_at` is the answer (merging updates the PR, so every recent merge is among them). `null` -- refused, unparseable, or no
 * merged PR in the window -- is a stated unknown, never "long ago": a refusal says nothing about when the last merge was.
 */
export function readLastMergedAt(run: (args: string[]) => string, repo: string): number | null {
  return askLastMerge(run, repo)?.at ?? null;
}

/**
 * THE ORG'S LATEST MERGE across `repos` (#4047): the work that could land includes rows whose code merges in `agent-org`, so a gap measured
 * in the project's repository alone tripped `no-merge-while-work-exists` falsely twice in a day. ONE call per repository. A repository
 * whose read is refused makes the answer `null` (unknown): the others' older times would put a merge further back than it may be, and that
 * is a false trip. A repository with no merged PR in its window says nothing and is skipped; none anywhere is `null` too.
 */
export function readLatestMerge(run: (args: string[]) => string, repos: readonly string[]): { at: number; repo: string; } | null {
  const asked = repos.map((repo) => ({ repo, merge: askLastMerge(run, repo) }));
  if (asked.some(({ merge }) => merge === null)) return null;
  let latest: { at: number; repo: string; } | null = null;
  for (const { repo, merge } of asked) {
    const at = merge?.at ?? null;
    latest = newerMerge(latest, at, repo);
  }
  return latest;
}

/**
 * THE LAST MERGE OF ONE REPOSITORY: `{ at }` (`at` is `null` for a repository with no merged PR among the newest-updated), or `null` when the
 * read was refused or unparseable. The two are told apart because only the second says nothing about the repository.
 */
function askLastMerge(run: (args: string[]) => string, repo: string): { at: number | null; } | null {
  try {
    return lastMergeOf(rows().lastMergeTextOf({ repo, window: MERGED_WINDOW, run }));
  } catch {
    return null;
  }
}

/** `out` is what `gh --jq` prints: a string RAW (no quotes) and the word `null` for an empty list, both of which `Date.parse` reads as NaN or a time. */
function lastMergeOf(out: string): { at: number | null; } | null {
  if (out.trim() === "null") return { at: null };
  const at = Date.parse(out.trim());
  return Number.isFinite(at) ? { at } : null;
}

/**
 * The newest merge seen so far after `at` and the repo it names: `at` when it is a merge newer than the newest
 * seen, the newest otherwise, so a repo with no merge leaves the newest standing.
 * @param latest the newest merge seen so far, with its repo
 * @param at the merge time just read, when there is one
 * @param repo the repository the merge time names
 * @returns the newest merge seen so far
 */
function newerMerge(latest: { at: number; repo: string; } | null, at: number | null, repo: string): { at: number; repo: string; } | null {
  const newer = at !== null && (latest === null || at > latest.at);
  return newer ? { at, repo } : latest;
}

/**
 * `published` is set only on a `workflow_dispatch` that concluded success: whether its `release / publish` job did too (see {@link isVerdict}). Absent on every other run.
 */
export type ReleaseRun = { id: number, event: string, status: string, conclusion: string | null, sha: string, createdAt: string, updatedAt: string, url: string, published?: boolean };

export type FailedJob = { id?: number, name: string, steps: string[] };

/**
 * `jobs` and `pending` are read only when the newest verdict is a failure; `null` is a read that was refused
 */
export type ReleaseRuns = { runs: ReleaseRun[], jobs?: FailedJob[] | null, pending?: string[] | null };

/** What a failed run's log says: the first error line of the step that failed, or why none is quoted (never an empty quote). */
export type FirstError = { line: string } | { unread: string };

/** One repository's release read: its runs (`null` is a refused list) and, while the newest verdict is a failure, the failed job's first error line. */
export type ReleaseFailureRead = { repo: string, runs: ReleaseRuns | null, firstError?: FirstError };

/** @returns what the read answers, or `null` for a refusal or an answer that is not JSON: a stated gap for the caller, never an empty answer */
export function tryJson(read: () => unknown): any {
  try {
    return read();
  } catch {
    return null;
  }
}
