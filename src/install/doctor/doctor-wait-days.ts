// @ts-check
/**
 * The doctor's "queued waits" rows (HEY-33): one for each of the last seven UTC days the board's record covers, and one for the week. It reads `wait-days.json` from the state folder the host file names, so it needs no board
 * key and no API.
 *
 * FEWER THAN SEVEN DAYS IS NEITHER A PASS NOR A FAIL. A breach is a WARNING row and never a failing one, as a long wait is (`longWaitChecks`): a failing row would block an update.
 */
import { messageOf } from "../../lib/attempt.ts";
import { parsePull } from "../../ticket-mode/board-view/pull-url.ts";
import { LONG_WAIT_MS, waitedWords } from "../../ticket-mode/board-view/waits/long-waits.ts";
import { loadWaitDays, waitDaysPath } from "../../ticket-mode/wait-days/file.ts";
import { dayOf, type FileDay, isBreach, type RecordedWait, type WaitDay, type WaitDays, waitLength } from "../../ticket-mode/wait-days/record.ts";
import { hostSettings } from "../instance-queue.ts";
import type { FileTextReader } from "./doctor-spans.types.ts";
import type { CoveredDay, WaitDaysRead } from "./doctor-wait-days.types.ts";
import type { Check } from "./rows/check-row.types.ts";

const DAY_MS = 86_400_000;
/** The minutes a day of waiting for files with nothing left to merge that make the row a warning. */
const FREE_MINUTES = 30;
const WEEK_DAYS = 7;
const LIMIT_WORDS = `${LONG_WAIT_MS / 3_600_000} hours on a merged pull request's files`;
const FIX = "a run was held on files that had merged: file a ticket naming the day, the run and what it waited on";

/** The record in the state folder the host file that `environment` names gives, read with `readText`. */
export function readWaitDays(environment: NodeJS.ProcessEnv = process.env, readText?: FileTextReader): WaitDaysRead {
  const settings = hostSettings(environment);
  return settings === null ? { kind: "none" } : recordAt(waitDaysPath(settings.stateDir), readText);
}

/** The record in the file at `path`, read with `readText`, or why it cannot be. */
function recordAt(path: string, readText?: FileTextReader): WaitDaysRead {
  try {
    const record = loadWaitDays(path, readText);
    return record === null ? { kind: "none" } : { kind: "read", record };
  } catch (error) {
    return { kind: "unreadable", why: `${path} cannot be read (${messageOf(error).split("\n", 1)[0]})` };
  }
}

/** The rows that say what `read` holds of the seven days up to `now`. PURE. */
export function waitDayRows(read: WaitDaysRead, now: number): Check[] {
  if (read.kind === "none") return [row("queued waits", "not recorded yet")];
  if (read.kind === "unreadable") return [warning("queued waits", read.why, "move the file aside: the board begins a new record on its next pass, and the week starts again")];
  const days = Array.from({ length: WEEK_DAYS }, (_, index) => dayOf(now - (WEEK_DAYS - 1 - index) * DAY_MS)).flatMap((date): CoveredDay[] => {
    const day = read.record.days[date];
    return day === undefined ? [] : [{ date, waits: longestFirst(day) }];
  });
  return [...days.map(({ date, waits }) => dayRow(date, waits)), weekRow(days), ...fileRows(read.record, days)];
}

/** The file figures' row of each of `days` that `record` holds them for. PURE. */
const fileRows = (record: WaitDays, days: readonly CoveredDay[]): Check[] => days.flatMap(({ date }) => {
  const found = record.days[date]?.files;
  return found === undefined ? [] : [fileRow(date, found)];
});

const row = (name: string, detail: string): Check => ({ name, ok: true, detail, fix: null });
const warning = (name: string, detail: string, fix: string): Check => ({ name, ok: true, detail, fix, warning: true });

/** The waits of `day`, the longest first. PURE. */
const longestFirst = (day: WaitDay): RecordedWait[] => Object.values(day.waits).toSorted((a, b) => waitLength(b) - waitLength(a) || (a.key < b.key ? -1 : 1));

/** The row of `date`: the longest of its `waits`, and every one over the limit on merged files, which makes it a warning. PURE. */
function dayRow(date: string, waits: readonly RecordedWait[]): Check {
  const name = `queued waits ${date}`;
  const [longest] = waits;
  if (longest === undefined) return row(name, "no queued wait");
  const breaches = waits.filter(isBreach);
  if (breaches.length === 0) return row(name, waitSentence(longest));
  const named = `over ${LIMIT_WORDS}: ${breaches.map(waitSentence).join(", ")}`;
  return warning(name, isBreach(longest) ? named : `longest: ${waitSentence(longest)}; ${named}`, FIX);
}

/** `wait` as a row says it, `A11-229 waited 2 h 5 min on A11-232's files (#18, merged)`: the pull request is named for a wait on merged files. PURE. */
function waitSentence(wait: RecordedWait): string {
  const on = wait.kind === "files" ? `${wait.on}'s files` : `${wait.on}, which blocks it`;
  const merged = wait.merged && wait.pull !== undefined ? ` (#${parsePull(wait.pull)?.number ?? wait.pull}, merged)` : "";
  return `${wait.key} waited ${waitedWords(waitLength(wait))} on ${on}${merged}`;
}

/** The row of `date`'s file figures: the `overrides`, the overlaps `start_anyway` passed, and the `free` minutes, waited for a file with nothing left to merge. A warning at one of the first or {@link FREE_MINUTES} of the second. PURE. */
function fileRow(date: string, { overrides, free }: FileDay): Check {
  const passed = Object.values(overrides).map(({ key, on, path }) => `${key} past ${on}${path === null ? "" : ` (${path})`}`);
  const minutes = Object.values(free).reduce((sum, each) => sum + each.minutes, 0);
  const named = passed.length === 0 ? "" : `: ${passed.join(", ")}`;
  const detail = `${passed.length} overlaps passed by start_anyway${named}; ${minutes} minutes waited for a file whose holder had nothing left to merge`;
  const name = `file waits ${date}`;
  return passed.length > 0 || minutes >= FREE_MINUTES ? warning(name, detail, "files were held for nothing: file a ticket naming the day and the runs") : row(name, detail);
}

/** The week's row: how many of the seven are covered `days`, and, only when all are, whether any held a breach. PURE. */
function weekRow(days: readonly CoveredDay[]): Check {
  const name = "queued waits week";
  const covered = `${days.length} of ${WEEK_DAYS} days`;
  if (days.length < WEEK_DAYS) return row(name, `${covered} recorded; no pass or fail until ${WEEK_DAYS}`);
  const breaching = days
    .map(({ date, waits }) => ({ date, found: waits.filter(isBreach) }))
    .filter(({ found }) => found.length > 0)
    .map(({ date, found }) => `on ${date} ${found.map(waitSentence).join(", ")}`);
  if (breaching.length === 0) return row(name, `${covered}: no queued run waited more than ${LIMIT_WORDS}`);
  return warning(name, `${covered}: ${breaching.join("; ")}`, FIX);
}
