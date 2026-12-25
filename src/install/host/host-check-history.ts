// @ts-check
/**
 * What `host:check` said after each update that moved `current`, one JSON line each, kept beside `update-status.json` (HEY-37).
 *
 * A CHECK ABOUT A WEEK NEEDS A WEEK OF READINGS. A11-354's After-merge check asks whether a DIVERGED, DRIFTED or `host-install-pending` finding lasted longer than one update cycle over 7 days. `host:check` is a live read and the status
 * file is overwritten every ten minutes, so nothing could answer it. The doctor reads this file (`doctor-host-history.ts`).
 *
 * EVERY FINDING IS KEPT, with its unit and problem only: the classes a check names are picked out by its reader, and `detail` is long prose that would bloat the file.
 *
 * A READING THAT IS NOT ONE IS KEPT AS FAILED, with why, so an entry never reads as a clear host when `host:check` said nothing about it.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { agentOrgHome, hostFilePath, readOrNull } from "../paths.ts";
import type { Env as Environment } from "../paths.types.ts";
import { runProgram } from "../programs/plugin-install.ts";
import type { ConventionsUpdate } from "../programs/plugin-install.types.ts";
import type { RunResult } from "../service.ts";
import type { EntryInput, HistoryEntry, HistoryFinding, HostCheckRequest, ReadingCandidate, Reading, Seams, UnvalidatedReport } from "./host-check-history.types.ts";
import { currentLink } from "../tool-copy/tool-versions.ts";
import { writeAtomic } from "../write-atomic.ts";
import { attempt } from "../../lib/attempt.ts";

/** A file of more lines than this is cut to its newest {@link TRIM_TO_LINES}. */
export const TRIM_ABOVE_LINES = 1000;
/** How many updates a cut file keeps: far more than the 7 days a reader needs. */
export const TRIM_TO_LINES = 500;
/** The mode of the history file: the person's, like the status file. */
const FILE_MODE = 0o644;

export const hostCheckHistoryPath = (environment: Environment, home: string): string => join(agentOrgHome(environment, home), "host-check-history.jsonl");

const linesOf = (text: string): string[] => text.split("\n").filter((line) => line.trim() !== "");

/** The entries the file's `text` holds. A line that does not parse or is no entry is skipped: a write cut short leaves one. PURE. */
export function parseHistory(text: string): HistoryEntry[] {
  return linesOf(text).flatMap((line) => {
    const parsed = attempt((): unknown => JSON.parse(line));
    return parsed.ok && isEntry(parsed.value) ? [parsed.value] : [];
  });
}

/** Whether a parsed `value` is an entry. PURE. */
function isEntry(value: unknown): value is HistoryEntry {
  const entry = value as Partial<HistoryEntry> | null;
  return Number.isFinite(entry?.at) && (entry?.from === null || typeof entry?.from === "string") && typeof entry?.to === "string" && isReading(entry?.reading);
}

function isReading(value: unknown): value is Reading {
  const reading = value as ReadingCandidate | null | undefined;
  if (reading?.ok === false) return typeof reading.why === "string";
  return reading?.ok === true && Array.isArray(reading.findings) && reading.findings.every(isFinding);
}

function isFinding(value: unknown): value is HistoryFinding {
  const finding = value as Partial<HistoryFinding> | null;
  return typeof finding?.unit === "string" && typeof finding.problem === "string";
}

/**
 * The update's last step after a `move` of `current`: run the NEW release's `host:check --json` from `tool` as a program of its own (the code running this update is the previous release's), and keep what it said at `path`. A reading
 * that failed is kept as failed. Never throws: a history that cannot be written is one failed line, and fails nothing. The program runner `run`, the clock `now`, the `node` binary and the environment `environment` are this machine's unless given.
 */
export function recordHostCheck({ tool, path, move }: HostCheckRequest, { run = runProgram, now = Date.now, node = process.execPath, env: environment = process.env }: Seams = {}): ConventionsUpdate {
  const kept = attempt(() => {
    const result = run(node, [join(currentLink(tool), "src", "bin.ts"), "host:check", "--json"], { ATOMAUT_HOST: hostFilePath(environment) });
    const entry = historyEntry({ at: now(), move, result });
    appendHistory(path, entry);
    return entry;
  });
  if (!kept.ok) return { said: [], failed: [`host check history: the reading for ${move.to} was not kept at ${path}: ${(kept.error as Error).message}`] };
  const { reading } = kept.value;
  const what = reading.ok ? `${reading.findings.length} ${reading.findings.length === 1 ? "finding" : "findings"}` : `a failed reading (${reading.why})`;
  return { said: [`host check history: kept ${what} for ${move.to} in ${path}`], failed: [] };
}

/** The entry for the `move` read at `at`, from the `result` of the `host:check` process. PURE. */
export const historyEntry = ({ at, move, result }: EntryInput): HistoryEntry => ({ at, ...move, reading: readingOf(result) });

/** The reading that `host:check --json`'s process holds: its `stdout` is read whatever the exit `status`, and its `stderr` says why when there is no report. PURE. */
export function readingOf({ status, stdout, stderr }: RunResult): Reading {
  const why = (said: string): Reading => ({ ok: false, why: [said, ...tellingLines(stderr)].join(": ") });
  if (status === null) return why("host:check did not run to an end");
  const parsed = attempt((): unknown => JSON.parse(stdout));
  const report = parsed.ok ? (parsed.value as UnvalidatedReport | null) : null;
  if (report?.asked === false) return { ok: false, why: `not asked: ${typeof report.why === "string" ? report.why : "no systemd user manager"}` };
  if (report?.asked !== true || !Array.isArray(report.findings) || !report.findings.every(isFinding)) return why(`host:check exited ${status} without a report`);
  return { ok: true, findings: report.findings.map(({ unit, problem }) => ({ unit, problem })) };
}

/** The first line of `stderr`, and the line that names the error when that is another: an uncaught error's first line is only where it was thrown. PURE. */
function tellingLines(stderr: string): string[] {
  const lines = linesOf(stderr).map((line) => line.trim());
  const named = lines.find((line) => /^\w*Error\b/.test(line));
  return [...new Set([...lines.slice(0, 1), ...(named === undefined ? [] : [named])])];
}

/**
 * Add `entry` as the last line of the file at `path`, and cut the file to its newest {@link TRIM_TO_LINES} once it passes {@link TRIM_ABOVE_LINES}. A last line cut short by an earlier write is closed first, so it does not swallow this one.
 * THROWS what the file system threw.
 */
export function appendHistory(path: string, entry: HistoryEntry): void {
  const before = readOrNull(path) ?? "";
  const line = `${before === "" || before.endsWith("\n") ? "" : "\n"}${JSON.stringify(entry)}\n`;
  const lines = linesOf(before + line);
  if (lines.length > TRIM_ABOVE_LINES) return writeAtomic(path, `${lines.slice(-TRIM_TO_LINES).join("\n")}\n`, FILE_MODE);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, line, { mode: FILE_MODE });
}
