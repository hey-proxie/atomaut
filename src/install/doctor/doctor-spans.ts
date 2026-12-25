// @ts-check
/**
 * The doctor's rows for the checks the board decides from span records (HEY-48): `A11-347 check` with the verdict, and `A11-347 record` with when the record began and what it covers. It reads the record files from the state
 * folder the host file names, so it needs no board key, no port and no paired browser.
 *
 * A CHECK THAT IS NOT DECIDED HAS NO ROW OF ITS NAME. The board's doctor window reads a missing row as unreadable, never as a pass (`doctor-loop.ts`'s "live-run hour"), so the undecided state is a warning on the record row.
 */
import { readFileSync } from "node:fs";
import { messageOf } from "../../lib/attempt.ts";
import { clock } from "../../lib/reading-words.ts";
import { waitedWords } from "../../ticket-mode/board-view/long-waits.ts";
import { SPAN_CHECKS } from "../../ticket-mode/span-record/checks.ts";
import type { SpanCheck } from "../../ticket-mode/span-record/checks.types.ts";
import { parseSpanRecord, spanRecordPath } from "../../ticket-mode/span-record/file.ts";
import { verdict, WINDOW_DAYS } from "../../ticket-mode/span-record/record.ts";
import type { SpanRecord, Verdict } from "../../ticket-mode/span-record/record.types.ts";
import type { Check } from "./rows/check-row.ts";
import { hostSettings } from "../instance-queue.ts";

const FIX_FAIL = "file a ticket naming the ticket, the day and what held it";
const FIX_UNREADABLE = "move the file aside and restart the board: it begins a new record";

/** What the doctor found of one check's record: none yet (or no host file), the record, or why the file cannot be read. */
export type SpanFileRead = Readonly<{ kind: "none" } | { kind: "read"; record: SpanRecord } | { kind: "unreadable"; path: string; why: string }>;

/** What the doctor found of each registered check's record, in the order of `SPAN_CHECKS`. */
export type SpansRead = readonly Readonly<{ check: SpanCheck; read: SpanFileRead }>[];

/** The records in the state folder the host file of `env` names, read with `readText`. */
export function readSpans(env: NodeJS.ProcessEnv = process.env, readText: (file: string) => string = (file) => readFileSync(file, "utf8")): SpansRead {
  const settings = hostSettings(env);
  return SPAN_CHECKS.map((check) => ({ check, read: settings === null ? { kind: "none" } : recordAt(spanRecordPath(settings.stateDir, check.file), readText) }));
}

/** The record in the file at `path`, read with `readText`, or why it cannot be. */
function recordAt(path: string, readText: (file: string) => string): SpanFileRead {
  try {
    return { kind: "read", record: parseSpanRecord(readText(path), path) };
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException)?.code === "ENOENT") return { kind: "none" };
    return { kind: "unreadable", path, why: messageOf(cause).split("\n")[0] };
  }
}

const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** The length `ms` as a row says it: whole hours as `3 h`, else as the board says a wait (`45 min`, `3 h 20 min`). PURE. */
const lengthWords = (ms: number): string => (ms >= 3_600_000 && ms % 3_600_000 === 0 ? `${ms / 3_600_000} h` : waitedWords(ms));

/** The rows of every registered check in `reads`, read at `now`. PURE. */
export const spanRows = (reads: SpansRead, now: number): Check[] => reads.flatMap(({ check, read }) => rowsOf(check, read, now));

/** The rows of `check` given what `read` found of its record, at `now`. PURE. */
function rowsOf(check: SpanCheck, read: SpanFileRead, now: number): Check[] {
  const record = `${check.check.split("#")[0]} record`;
  if (read.kind === "none") return [{ name: record, ok: true, detail: "not recorded yet: the record begins at the release that keeps it", fix: null }];
  if (read.kind === "unreadable") return [{ name: record, ok: true, detail: `${read.path} cannot be read (${read.why})`, fix: FIX_UNREADABLE, warning: true }];
  const result = verdict(read.record, now, check.limitMs);
  const began = `the record began ${day(read.record.since)} at the release that keeps it`;
  if (result.kind === "undecided") return [{ name: record, ok: true, detail: `not decided: ${undecidedWords(began, result)}`, fix: null, warning: true }];
  const decided = result.kind === "pass" ? passRow(check, result) : failRow(check, result);
  return [decided, { name: record, ok: true, detail: `${began}, and covers the last ${WINDOW_DAYS} days; what held before it is not in it`, fix: null }];
}

/** Why the `result` is not decided: how many of the days the record covers, which `began` says the start of, and the time the board was down. PURE. */
function undecidedWords(began: string, result: Extract<Verdict, { kind: "undecided" }>): string {
  const covers = result.coveredDays < WINDOW_DAYS ? [`${began}, and covers ${result.coveredDays} of ${WINDOW_DAYS} days`] : [];
  const gap = result.longestGap;
  const down = result.downMs > 0 && gap !== null ? [`the board was down for ${lengthWords(result.downMs)} of the last ${WINDOW_DAYS} days (longest gap ${lengthWords(gap.ms)} from ${clock(gap.from)})`] : [];
  return [...covers, ...down].join("; ");
}

/** The row of `check`, which passed with `result`: how many spans were read, and the longest. PURE. */
function passRow(check: SpanCheck, result: Extract<Verdict, { kind: "pass" }>): Check {
  const count = `${result.count} spans read over ${WINDOW_DAYS} days`;
  const longest = result.longest === null ? "" : `; longest ${spanLengthWords(result.longest.length)} (${result.longest.label})`;
  return { name: check.row, ok: true, detail: `pass: ${count}${longest}`, fix: null };
}

/** The length `ms` of a span as a row says it: under an hour to the second (`10 min 30 s`, as a 10 minute limit is breached by seconds), else as {@link lengthWords}. PURE. */
function spanLengthWords(ms: number): string {
  const seconds = Math.round(ms / 1_000);
  if (seconds >= 3_600 || seconds % 60 === 0) return lengthWords(ms);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** The row of `check`, which failed with `result`: the longest breach, its start and length, and the limit. PURE. */
function failRow(check: SpanCheck, result: Extract<Verdict, { kind: "fail" }>): Check {
  const { breach } = result;
  const still = breach.open ? ", still open" : "";
  const detail = `fail: ${check.spanWords(breach)} from ${clock(breach.since)} on ${day(breach.since)} for ${spanLengthWords(breach.length)}${still}, over the ${spanLengthWords(check.limitMs)} limit; ${result.count} spans read`;
  return { name: check.row, ok: false, detail, fix: FIX_FAIL, at: breach.since };
}
