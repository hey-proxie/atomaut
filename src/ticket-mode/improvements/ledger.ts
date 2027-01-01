/**
 * `<stateDir>/tickets/improvements/ledger.jsonl` (HEY-642): one line when an attempt at an improvement starts and one when it ends, so a failed one is not repeated. Lines are only ever added.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import { DAY_MS } from "../retro-figures/record.ts";
import type { Attempt, Candidate, EndedLine, LedgerLine, PatchedLine, StartedLine } from "./ledger.types.ts";

/** How long a problem waits after a live attempt that did not help. */
export const WAIT_MS = 30 * DAY_MS;
const WEEK_MS = 7 * DAY_MS;

export const ledgerPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "improvements", "ledger.jsonl");

/** Every line of the ledger under `stateDirectory`, one that cannot be read (a write cut short) left out. */
export const readLedger = (stateDirectory: string): LedgerLine[] => textOf(ledgerPath(stateDirectory)).split("\n").flatMap(lineOf);

/** The text of the ledger at `path`, empty when there is none. THROWS when the file is there and cannot be read. */
function textOf(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

function lineOf(text: string): LedgerLine[] {
  const parsed = attempt(() => JSON.parse(text) as LedgerLine);
  return parsed.ok && isLedgerLine(parsed.value) ? [parsed.value] : [];
}

/** Whether `line` holds every field its kind is read for. PURE. */
function isLedgerLine(line: LedgerLine | null): boolean {
  if (typeof line?.id !== "string" || !Number.isFinite(new Date(line.at ?? NaN).getTime())) return false;
  if (line.kind === "patch") return typeof line.patchHash === "string";
  if (line.kind === "start") return [line.fingerprint, line.patchHash, line.mode].every((field) => typeof field === "string");
  return line.kind === "end" && typeof line.verdict === "string" && (line.costUsd === null || Number.isFinite(line.costUsd));
}

/** Add `line` to the ledger under `stateDirectory`, on a line of its own even after one cut short. */
export function appendLedger(stateDirectory: string, line: LedgerLine): void {
  const path = ledgerPath(stateDirectory);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const text = textOf(path);
  const start = text === "" || text.endsWith("\n") ? "" : "\n";
  appendFileSync(path, `${start}${JSON.stringify(line)}\n`, { mode: 0o600 });
}

/** Each attempt of `lines`, in the order they started. PURE. */
export function attemptsOf(lines: readonly LedgerLine[]): Attempt[] {
  const ends = new Map(lines.filter((line): line is EndedLine => line.kind === "end").map((line) => [line.id, line]));
  const patches = new Map(lines.filter((line): line is PatchedLine => line.kind === "patch").map(({ id, patchHash }) => [id, patchHash]));
  return lines.filter((line): line is StartedLine => line.kind === "start").map((line) => ({ ...line, patchHash: patches.get(line.id) ?? line.patchHash, end: ends.get(line.id) ?? null }));
}

/** Whether an attempt, by its `mode` and `end`, was a live one that could have spent on trials: an interrupted one may have. */
const hasSpent = ({ mode, end }: Attempt): boolean => mode === "live" && end?.ran !== false;

/** Whether a live attempt showed no gain, by its `end`: rejected, inconclusive, or none, interrupted before it could say. */
const didNotHelp = ({ end }: Attempt): boolean => end === null || end.verdict === "rejected" || end.verdict === "inconclusive";

/** Why `candidate` may not be tried at `now` after `attempts`, or null when it may. PURE. */
export const refusalOf = (attempts: readonly Attempt[], candidate: Candidate, now: number): string | null =>
  triedRefusal(attempts, candidate) ?? waitRefusal(attempts, candidate.fingerprint, now);

/** Why the patch `patchHash` may not be tried on the problem `fingerprint` again after `attempts`, or null when it may. PURE. */
export function triedRefusal(attempts: readonly Attempt[], { fingerprint, patchHash }: Candidate): string | null {
  const tried = attempts.find((each) => hasSpent(each) && each.fingerprint === fingerprint && each.patchHash === patchHash);
  return tried === undefined ? null : `this patch was already tried on this problem (attempt ${tried.id})`;
}

/** Why no patch may be tried on the problem `fingerprint` at `now` after `attempts`, or null when one may. PURE. */
export function waitRefusal(attempts: readonly Attempt[], fingerprint: string, now: number): string | null {
  const until = waitsUntil(attempts, fingerprint, now);
  return until === null ? null : `this problem waits until ${new Date(until).toISOString()} after an attempt that did not help`;
}

/** Until when the problem `fingerprint` waits at `now` after `attempts`, or null when it does not. A simulated attempt measured nothing, so it makes none wait. PURE. */
export function waitsUntil(attempts: readonly Attempt[], fingerprint: string, now: number): number | null {
  const failed = attempts.filter((each) => each.fingerprint === fingerprint && hasSpent(each) && didNotHelp(each));
  const until = Math.max(...failed.map(({ at, end }) => (end === null ? at : end.at) + WAIT_MS));
  return until > now ? until : null;
}

/**
 * Why the problem `fingerprint` may not be tried on `inputs` again after `attempts`, or null when it may: a live attempt on them that ran no trial would only stop the same way. PURE.
 */
export function unchangedRefusal(attempts: readonly Attempt[], fingerprint: string, inputs: string): string | null {
  const stopped = attempts.find((each) => each.mode === "live" && each.fingerprint === fingerprint && each.end?.inputs === inputs);
  return stopped === undefined ? null : `nothing has changed since attempt ${stopped.id}, which ran no trial: ${stopped.end?.reason}`;
}

/** Why no live attempt may start at `now`, when `attempts` hold `perWeek` of them from the last 7 days, or null. PURE. */
export function weeklyRefusal(attempts: readonly Attempt[], now: number, perWeek: number): string | null {
  const recent = attempts.filter((each) => hasSpent(each) && now - each.at < WEEK_MS);
  return recent.length < perWeek ? null : `${recent.length} live attempts started in the last 7 days, and ${perWeek} may`;
}
