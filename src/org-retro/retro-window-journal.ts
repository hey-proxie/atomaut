/**
 * Split out of `src/org-retro/retro-window-and-journal-patterns.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: ClassBudget, MERGED_READ_LIMIT, MS_PER_SECOND, MergedMark, ReadClass, RetroReads, TICK_MINUTES, admitItem, claimedAtOf, freshRetroReads, idleSinceOf, median, mergedPopulation, pauseEventOf, readJournal, readMergedUpdatedSince, readSafetyCheckDenials, readTurns, recentTranscripts, runThrough, utcDate. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { attempt } from "../lib/attempt.ts";
import { CLAIM_RECORD_MARKER } from "../claim-labels.ts";
import { claudeTurns, codexTurns, transcriptFiles } from "../token-audit.ts";
import { IDLE_CLAIMANT_MS } from "../idle-claimant.ts";
import {
  safetyCheckDenials, type SafetyCheckDenialReading,
} from "../safety-check-denial-incident.ts";
import { type StallState } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { asListJson, readRowsSince, type SinceRead } from "../ticket-port/rows-since.ts";

export const MS_PER_SECOND = 1000;

/**
 * Minutes one tick stands for. The tick runs about every 2.1 minutes (`repeating-lines.ts` measured it), so 2 UNDERSTATES
 * idle time slightly: the figure is a floor, and a floor is the honest direction for "how long did the org sit idle".
 */
export const TICK_MINUTES = 2;

/** @param ms @returns {string} the UTC date, `YYYY-MM-DD` */
export function utcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** @param numbers @returns {number | null} `null` for none, never `0` */
export function median(numbers: number[]): number | null {
  if (numbers.length === 0) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The most merged PRs one repository's read may return. `gh` pages through them to reach it; the old read stopped at 200, which a multi-repository count
 * reaches in a day. A read that returns this many may have stopped short, so it is `unknown` and never a count that is quietly too low.
 */
export const MERGED_READ_LIMIT = 1000;

/**
 * The connection readers take a `run` that answers text; this file's seam answers parsed JSON and `null` for a refusal, so the text is its re-serialisation and a refusal is a
 * THROW, the reader's own "could not read" (the cause is not narrated per read, as `ghJson` says).
 * @param read @returns {(args: string[]) => string}
 */
export const runThrough = (read: (args: string[]) => any) => (args: string[]): string => {
  const answer = read(args);
  if (answer === null) throw new Error("the read was refused");
  return JSON.stringify(answer);
};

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
 * THE RETRO READS (agent-org#1081): how many reads of each class this process made, and the seconds they took, for the one line each due tick prints. Counted where the
 * reads are MADE (`ghJson` for `pages` and `lists`, `readFileAt` for `contents`), so a test's fake is not counted. `resetRetroTally` starts a tick's count.
 */
export type ReadClass = "pages" | "lists" | "contents";

/** @param since @returns {any[] | null} `null` only when NO transcript root could be listed at all */
export function readTurns(since: number): any[] | null {
  const home = process.env.HOME ?? "";
  const claudeRoot = join(home, ".claude", "projects");
  const codexRoot = join(home, ".codex", "sessions");
  if (!attempt(() => readdirSync(claudeRoot)).ok) return null;
  const turns = [];
  for (const file of recentTranscripts(claudeRoot, since)) {
    try { turns.push(...claudeTurns(readFileSync(file, "utf8"))); } catch { /* one unreadable transcript is skipped, the rest still count */ }
  }
  for (const file of recentTranscripts(codexRoot, since)) {
    try { turns.push(...codexTurns(readFileSync(file, "utf8"), "codex-reviewers")); } catch { /* as above */ }
  }
  return turns;
}

/**
 * THE LIVE READ OF THE SAFETY-CHECK DENIALS (a11ign#4957): every Claude transcript touched since `since`, through the pure `safetyCheckDenials`. `null` only when the transcript root
 * could not be listed at all; a transcript that cannot be read or parsed is counted in `unreadable` and contributes nothing. Codex transcripts are not read: the denial is Claude Code's.
 * @param read @returns {SafetyCheckDenialReading | null}
 * @param read.since THE LIVE READ OF THE SAFETY-CHECK DENIALS (a11ign#4957): every Claude transcript touched since `since`, through the pure `safetyCheckDenials`.
 * @param read.root the string
 */
export function readSafetyCheckDenials({ since, root = join(process.env.HOME ?? "", ".claude", "projects") }: { since: number; root?: string; }): SafetyCheckDenialReading | null {
  if (!attempt(() => readdirSync(root)).ok) return null;
  const reading: SafetyCheckDenialReading = { incidents: [], unreadable: 0 };
  for (const file of recentTranscripts(root, since)) {
    const found = attempt(() => safetyCheckDenials({ text: readFileSync(file, "utf8"), file, since }));
    if (!found.ok || found.value === null) reading.unreadable += 1; else reading.incidents.push(...found.value);
  }
  return reading;
}

/**
 * Transcripts untouched since before the window cannot hold a turn inside it, so their (large) text is never parsed.
 * @param root @param {number} since @returns {string[]}
 */
function recentTranscripts(root: string, since: number): string[] {
  return transcriptFiles(root).filter((file) => {
    try { return statSync(file).mtimeMs >= since; } catch { return false; }
  });
}

/** @param unit @returns {string | null} */
export function readJournal(unit: string): string | null {
  try {
    return execFileSync("journalctl", ["--user", "-u", unit, "--since", "-24h", "--no-pager", "-o", "short-iso"],
      { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

/**
 * WHEN A HOLDER'S IDLE RUN BEGAN, from what the gate remembers of it (`claim-stalls.json`, written every tick by `nextStallState`): an `idle-watch` entry carries `idleSince`; an
 * idle NUDGE carries only `nudgedAt`, sent when the run reached `IDLE_CLAIMANT_MS`, so the start is that long before it -- an ESTIMATE, and the short side (the run was at least that long).
 * Anything else (a stall nudge, a vacating row, no entry) is not an idle run, so `null`, which the detector reads as CANNOT TELL.
 */
export function idleSinceOf(entry: StallState[string]): number | null {
  if (typeof entry.idleSince === "number") return entry.idleSince;
  return entry.idle === true && typeof entry.nudgedAt === "number" ? entry.nudgedAt - IDLE_CLAIMANT_MS : null;
}

/**
 * THE RETRO'S MEMORY OF ITS MERGED READS AND ACCEPTANCE FILES (agent-org#1081), kept in the state entry (`RETRO_READS_FILE`) by the gate's daily pass only.
 * `marks`: per `repo|select`, the merged rows the last walk left and the newest `updatedAt` it saw; a later walk reads only the pages above that mark.
 * `contents`: per `repo|path|oid`, an acceptance file's text AT ITS MERGE COMMIT, which cannot change, so it is read once. Open pull requests are never cached.
 * `walked`, `used` and `fullReads` belong to THIS tick: a key walked already reads no page, a key touched is kept, and a repository read in full is named in the line.
 */
type MergedMark = { updatedAt: string; rows: Record<string, unknown>[]; };

/**
 * `keep` is set by `readRetroReads` (the daily pass only) and writes the memory as it is read (agent-org#1089): a cut gate leaves what it read for the next tick.
 * `budget` is the class being read this tick, set by `readRetroClasses` and never by a manual run (`ClassBudget`).
 * `holdMark` and `holdText` put a mark or a text in `marks` or `contents`, the only writes a reader makes to them.
 */
export type RetroReads = {
  marks: Record<string, MergedMark>; contents: Record<string, string>; unreadable: boolean;
  walked: Set<string>; used: Set<string>; fullReads: string[]; keep?: () => void; budget?: ClassBudget;
  holdMark: (key: string, mark: MergedMark) => void; holdText: (key: string, text: string) => void;
};

/**
 * A class's own budget this tick (agent-org#1089): `past()` is true once the tick has spent `RETRO_TICK_BUDGET_MS`. Each item the class reaches
 * (`acceptanceOf`, `readNamingPrs`) counts in `items`; an item it reaches past the budget is not read, counts in `refused`, and reads as `null` (`unknown`).
 */
export type ClassBudget = { past: () => boolean; items: number; refused: number; };

/**
 * The pull requests MERGED and UPDATED at or after `since`, newest update first, in `gh pr list --json` shape, with NO merge-time filter (agent-org#1081). A merged row
 * is updated when it merges, and again when its body or comments change, so a caller that keeps the rows it has and walks only the pages above its mark (the newest
 * `updatedAt` it saw) reads what changed, and a body edited after the merge is among those rows. The caller keeps the rows whose own time it means (`mergedAt`).
 * A window longer than `maxPages` THROWS, as `readRowsSince` does: the caller reads in full instead.
 */
export function readMergedUpdatedSince({ repo, select, run, since, maxPages }: { repo: string; select: string; run: Parameters<typeof readRowsSince>[0]["run"]; since: string; maxPages?: number; }): Record<string, unknown>[] {
  const ask: SinceRead = { kind: "pullRequests", states: ["MERGED"], orderBy: "UPDATED_AT", repo, select: `${select} mergedAt`, since, ...(maxPages === undefined ? {} : { maxPages }) };
  return readRowsSince({ ask, run }).map(asListJson);
}

/**
 * A memory for this tick: an empty one (a manual run's, which writes nothing, a test's, and the one a tick starts from when the state entry is missing or
 * unreadable), or one holding copies of the `kept` marks and contents the state entry held.
 */
export function freshRetroReads({ unreadable = false, kept = { marks: {}, contents: {} } }: { unreadable?: boolean; kept?: Pick<RetroReads, "marks" | "contents">; } = {}): RetroReads {
  const marks = { ...kept.marks };
  const contents = { ...kept.contents };
  return {
    marks, contents, unreadable, walked: new Set(), used: new Set(), fullReads: [],
    holdMark: (key, mark) => { marks[key] = mark; },
    holdText: (key, text) => { contents[key] = text; },
  };
}

/**
 * ONE ITEM OF THE CLASS BEING READ (agent-org#1089): `false` once this tick's budget has passed, and the item is counted as refused. `cached` items are counted and admitted,
 * since a kept text is no read. Outside `readRetroClasses` there is no budget and every item is admitted.
 */
export function admitItem(memory: RetroReads, { cached = false }: { cached?: boolean; } = {}): boolean {
  const budget = memory.budget;
  if (budget === undefined) return true;
  budget.items += 1;
  if (cached || !budget.past()) return true;
  budget.refused += 1;
  return false;
}

/** The newest claim record's own time, or `null`: the clock of the claim a row's holder began (`claimedBranchOf`'s reading of the same comments). */
export function claimedAtOf(comments: { body?: string; createdAt?: string; }[]): number | null {
  const at = comments.filter((c) => (c.body ?? "").includes(CLAIM_RECORD_MARKER)).map((c) => Date.parse(String(c.createdAt))).filter(Number.isFinite);
  return at.length === 0 ? null : Math.max(...at);
}

/** @returns `null` for a `line` that is not JSON, has no readable time, or is neither an `enter` nor a `leave` */
export function pauseEventOf(line: string): { kind: "enter" | "leave"; at: number; } | null {
  const parsed = attempt(() => JSON.parse(line) as { kind?: unknown; at?: unknown; } | null);
  if (!parsed.ok) return null;
  const { kind, at: stamp } = parsed.value ?? {};
  const at = typeof stamp === "string" ? Date.parse(stamp) : Number.NaN;
  const isPauseEvent = Number.isFinite(at) && (kind === "enter" || kind === "leave");
  return isPauseEvent ? { kind, at } : null;
}
