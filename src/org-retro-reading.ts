/**
 * Split out of `src/org-retro.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: DORA_TICK_BUDGET_MS, compareReadings, heldLines, idleClaimLines, idleClaimedHoursLines, inertOptionLines, journalDerivedLines, keepReading, keepReadings, keptReadings, mergedRowOpenLines, pauseLine, recordReading, retroReadsLine, safetyDenialLines, stallLines, untieredSweepOrder, untieredSweepTick. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ACCOUNT_LIMIT_LOG } from "./account-limit.ts";
import { READY_LABEL } from "./claim-labels.ts";
import { IDLE_CLAIM_INCIDENT_MINUTES, incidentSummary } from "./idle-claim-incident.ts";
import { safetyCheckDenialSummary } from "./safety-check-denial-incident.ts";
import { INERT_OPTION_MINUTES, inertOptionSummary } from "./inert-option-incident.ts";
import { MERGED_ROW_OPEN_MINUTES, mergedRowOpenSummary } from "./merged-row-open-incident.ts";
import {
  untieredReadyRows, untieredOffer, untieredSweepKey, parseUntieredMemory, UNTIERED_MEMORY_FILE,
  type UntieredRow,
} from "./untiered-ready-rows.ts";
import { HAIKU_TIER_LABEL } from "./worker-profile.ts";
import {
  NUMBERS, PAUSED_SHARE, READINGS_FILE, buildReport, counted, previousReading, readReadings,
  redPrStats, verdictFor,
} from "./org-retro/journal-stats-and-verdicts.ts";
import { attempt } from "./lib/attempt.ts";
import {
  MS_PER_SECOND, RETRO_TALLY, TICK_MINUTES, UNKNOWN, attemptDora, duration,
  type IdleClaimedHours, type PauseReading, type ReadClass, type RetroReads,
} from "./org-retro/retro-window-and-journal-patterns.ts";

/**
 * The wall the DORA read may spend in ONE tick before it stops BETWEEN repositories (#3736). Derived from `tick-cost.jsonl`: a tick without the DORA read has a gate phase of
 * 22 to 24 s and the wake after it up to 46 s, against `TimeoutStartSec=600`, and one repository's read is itself bounded (`REPOSITORY_BUDGET_MS`, 240 s). So the worst tick is about
 * 24 + 60 + 240 + 46 = 370 s, with 230 s to spare, and a healthy one reads two or three repositories and leaves the rest to the next tick (every 2 minutes).
 * MEASURED 2026-10-06 (a cold cache, real `gh`, eight repositories): tick 1 read two (263 s: the budget is checked BETWEEN repositories, so one started at 59 s runs to its own end), tick 2 read the other six in 17 s.
 * At least ONE repository is read per tick whatever this is, so a budget below one repository's read still makes progress.
 */
export const DORA_TICK_BUDGET_MS = 60 * 1000;

/**
 * THE UNTIERED-READY SWEEP, once per gate tick (a11ign/agent-org#636): the order to `product-manager` when `untieredReadyRows` is `read` with a count above zero on this tick and
 * on the one before. THE PREVIOUS TICK'S COUNT IS KEPT IN THE STATE DIR (`UNTIERED_MEMORY_FILE`), written every tick and rewritten as `null` for an `unknown` one, so an unread
 * tick breaks the run. NEVER THROWS: a refused read offers nothing, and a memory that cannot be kept is a miss (the offer is one tick later), not an error.
 * @returns
 */
export function untieredSweepTick({ stateDir, log, readUntiered }: { stateDir: string; log: (line: string) => void; readUntiered: () => ReturnType<typeof untieredReadyRows> | null; }): ReturnType<typeof untieredSweepOrder>[] {
  try {
    const path = join(stateDir, UNTIERED_MEMORY_FILE);
    const previous = parseUntieredMemory(attemptDora(() => JSON.parse(readFileSync(path, "utf8"))));
    const { rows, memory } = untieredOffer(attemptDora(readUntiered), previous);
    keepReadings(path, memory);
    return rows === null ? [] : [untieredSweepOrder(rows)];
  } catch (err: any) {
    log(`org-retro: could not read the untiered ready rows (${String(err?.message ?? err).split("\n")[0]}) -- no ready-rows-untiered order this tick.\n`);
    return [];
  }
}

/**
 * THE ORDER THE GATE HANDS `product-manager` for the untiered-ready sweep (a11ign/agent-org#636): the count of `ready` rows with no tier decision was above zero on two
 * consecutive ticks. It names every row and carries the answer, so the session decides rather than re-derives. A JUDGMENT cause, discriminated on the sorted rows: the same stock is
 * the same `causeKey`, one question, and a stock that changed is a new one.
 * @param rows the rows to name, sorted (`untieredOffer`'s)
 */
export function untieredSweepOrder(rows: UntieredRow[]) {
  const key = untieredSweepKey(rows);
  return {
    session: "product-manager",
    cause: "ready-rows-untiered", // A LITERAL, for `retrospectiveOrder`'s reason
    subject: "ready-rows",
    discriminator: key,
    prompt: `${rows.length} \`${READY_LABEL}\` row(s) have made NO tier decision, and the count has been above zero on two consecutive ticks:\n`
      + rows.map((r) => `  ${r.name} ${r.title}`).join("\n") + "\n"
      + `The chairman's direction is that every mechanical row with a machine-checkable Acceptance is \`${HAIKU_TIER_LABEL}\`, rows already ready and not yet claimed included. `
      + `For each row above: put \`${HAIKU_TIER_LABEL}\` on it if it is mechanical and its Acceptance is machine-checkable, or write a line opening \`Tier: sonnet -- <reason>\` `
      + "(in the body or a comment, outside a code fence, with a reason) on the others. The decision is a field, not a sentence: a row with neither is counted again. "
      + "THIS ORDER DOES NOT TIER THE ROWS FOR YOU: which tier a row deserves is yours. It returns unchanged while the same rows are untiered, and as a new question when the set changes.",
    causeKey: `product-manager/ready-rows-untiered/${key}`,
  };
}

/** Written to a sibling and renamed, so a tick killed mid-write leaves the readings it had. A cache that cannot be written is a miss, never an error. */
export function keepReadings(path: string, content: object) {
  attemptDora(() => {
    writeFileSync(`${path}.tmp`, JSON.stringify(content));
    renameSync(`${path}.tmp`, path);
  });
}

/**
 * What the cache holds for `date`: the `now` the first repository was read at, and each repository's reading by name. The old shape (`{ date, report }`) has no
 * `readings`, so it reads as a miss, as does a file that cannot be read or parses to anything else.
 * @param path @param {string} date @returns {{ now: number | null, readings: Record<string, any> }}
 */
export function keptReadings(path: string, date: string): { now: number | null; readings: Record<string, any>; } {
  const kept = attemptDora(() => JSON.parse(readFileSync(path, "utf8")));
  const usable = kept?.date === date && Number.isFinite(kept.now) && kept.readings !== null && typeof kept.readings === "object";
  return usable ? { now: kept.now, readings: kept.readings } : { now: null, readings: {} };
}

/**
 * Each number the report holds against the previous reading. The population is the REPORT's own `numbers`, so a number with no declared direction
 * is found here, in the report, and printed as a defect. `declarations` are the numbers whose direction is decided at run time: the DORA metrics
 * of the repositories the project declares (`dora.ts`'s own table), each of which may be `undefinedToday`.
 * @param numbers the report's own numbers
 * @param previous the previous reading each number is held against
 * `pause` (from `pauseOf`) turns a `worse` into `paused` when the pause covers more than half of either window; `null` (unknown) leaves every verdict as it was.
 * @param [declarations]
 * @param [pause]
 */
export function compareReadings(numbers: Record<string, number | null>, previous: ReturnType<typeof previousReading>, declarations: readonly { id: string; label: string; better: "lower" | "higher"; undefinedToday?: boolean; }[] = [], pause: PauseReading | null = null) {
  return Object.entries(numbers).map(([id, current]) => {
    const declared = NUMBERS.find((n) => n.id === id) ?? declarations.find((n) => n.id === id);
    const before = previous.status === "read" ? (previous.numbers[id] ?? null) : null;
    const direct = declared === undefined ? ("undeclared" as const)
      : "undefinedToday" in declared && declared.undefinedToday ? ("undefined" as const) : verdictFor({ better: declared.better, previous, id, current });
    const pausedDay = pause !== null && (pause.current > PAUSED_SHARE || pause.previous > PAUSED_SHARE);
    const verdict = direct === "worse" && pausedDay ? ("paused" as const) : direct;
    const delta = current !== null && before !== null ? current - before : null;
    return { id, label: declared?.label ?? id, current, previous: before, delta, verdict };
  });
}

/**
 * THE STALL LINE: a window in which NOTHING MERGED is a stall whatever else the numbers say, and the idle minutes beside it say how
 * much claimable work waited through it. Printed only for a window that READ as zero merges: an unreadable list is `unknown` above
 * and is never a stall (#1286). The 2026-10-01 window is the positive control: zero merges while #2824 was refused for 211 ticks.
 * @param report @returns {string[]}
 * @param report.merged the merged
 * @param report.idle the idle
 */
export function stallLines({ merged, idle }: ReturnType<typeof buildReport>): string[] {
  if (merged === null || merged.count > 0) return [];
  const waited = idle !== null && idle.idleMinutes > 0 ? `; a claimable row waited ${idle.idleMinutes} idle minutes through it` : "";
  return [`- STALL: no PR merged in the window${waited}`];
}

/**
 * A PR red ONLY because it carries a hold is not a breakage, and is never silently dropped either: it is named here with its holder and for how
 * long it has been held red. Printed only when there is one, so an ordinary day's report does not grow a line of zeros.
 * @param held @returns {string[]}
 */
export function heldLines(held: NonNullable<ReturnType<typeof redPrStats>>["held"]): string[] {
  if (held.length === 0) return [];
  const each = held.map((h) => `#${h.number} (${h.holders.join(", ")}${h.minutes === null ? "" : `, red ${duration(h.minutes)}`})`);
  return [`- Red PRs held on purpose (not counted above): ${held.length}: ${each.join("; ")}`];
}

/** @param report @returns {string[]} */
export function journalDerivedLines(report: ReturnType<typeof buildReport>): string[] {
  const { idle, releases, stalls } = report;
  const unreadJournal = `${UNKNOWN} (the tick journal could not be read)`;
  const unreadLedger = `${UNKNOWN} (the wake ledger could not be read)`;
  return [
    idle === null ? `- Idle minutes while a claimable row existed: ${unreadJournal}`
      : `- Idle minutes while a claimable row existed: ${idle.idleMinutes} (${idle.ticksWithIdleOffer} of ${idle.ticks} ticks offered a Ready row nobody could take; inferred from the journal at ${TICK_MINUTES} min a tick, a floor${idle.pausedIdleMinutes > 0 ? `; ${idle.pausedIdleMinutes} min in the pause, excluded` : ""})`,
    stalls === null ? `- Stalls (org-stalled wakes): ${unreadLedger}` : `- Stalls (org-stalled wakes): ${stalls.orgStalled}; claim-stalled wakes: ${stalls.claimStalled}`,
    releases === null ? `- Claim-stall voidings (claims that stopped moving: stalled, gone): ${unreadJournal}`
      : `- Claim-stall voidings (claims that stopped moving: stalled, gone): ${releases.voided} (${counted(releases.byReason)}); other releases, not voidings: ${counted(releases.otherReleases)}`,
    stalls === null ? `- org-health offers by signal: ${unreadLedger}` : `- org-health offers by signal: ${counted(stalls.healthBySignal)}`,
  ];
}

/**
 * THE WORKER-HOURS IDLE ON A CLAIMED ROW (#4957): the number, and how it was read, so a reader can set it beside a hand count. `null` is a population nobody could read.
 * @param reading @returns {string[]}
 */
export function idleClaimedHoursLines(reading: IdleClaimedHours | null): string[] {
  const label = "- Worker-hours idle on a claimed row with no declaration";
  if (reading === null) return [`${label}: ${UNKNOWN} (a declared tracker, a repository's open pull requests or the worker declarations could not be read)`];
  const undated = reading.undated.length === 0 ? "" : `; not counted, claim undated: ${reading.undated.join(", ")}`;
  return [`${label}: ${reading.hours} (${reading.idleClaims} of ${reading.claims} claimed rows across every declared tracker; a floor, read now from each holder's claim, open pull requests and last declaration${undated})`];
}

/**
 * THE CLAIMS THAT WERE NOT FINISHING (#4642, class `row-not-finishable`): the count and the first three refs. `null` is a population nobody could read.
 * @param summary @returns {string[]}
 */
export function idleClaimLines(summary: ReturnType<typeof incidentSummary>): string[] {
  if (summary === null) return [`- Claims idle past ${IDLE_CLAIM_INCIDENT_MINUTES} minutes with no open PR or nothing pending on it: ${UNKNOWN} (the claim memory, the herdr listing or the open-PR list could not be read)`];
  const first = summary.count === 0 ? "" : `; first: ${summary.first.join(", ")}`;
  return [`- Claims idle past ${IDLE_CLAIM_INCIDENT_MINUTES} minutes with no open PR or nothing pending on it: ${summary.count}${first}`];
}

/**
 * THE ROWS LEFT OPEN AFTER THEIR DELIVERABLE MERGED (#4769, class `row-not-finishable`): the count and the first three refs. `null` is a population nobody could read.
 * @param summary @returns {string[]}
 */
export function mergedRowOpenLines(summary: ReturnType<typeof mergedRowOpenSummary>): string[] {
  const label = `- Rows still open more than ${MERGED_ROW_OPEN_MINUTES} minutes after their deliverable merged`;
  if (summary === null) return [`${label}: ${UNKNOWN} (an open-row or pull-request list of a declared repository could not be read)`];
  const first = summary.count === 0 ? "" : `; first: ${summary.first.join(", ")}`;
  return [`${label}: ${summary.count}${first}`];
}

/**
 * AN OPTION A MERGED PULL REQUEST DECLARED AS A CONSUMER'S TO SET, STILL UNSET (agent-org#839, class `closed-on-merge-not-outcome`): the count, the files and keys and their fix. `null` is a
 * population nobody could read.
 * @param summary @returns {string[]}
 */
export function inertOptionLines(summary: ReturnType<typeof inertOptionSummary>): string[] {
  const label = `- Merged options a consumer has not set, more than ${INERT_OPTION_MINUTES} minutes after the merge`;
  if (summary === null) return [`${label}: ${UNKNOWN} (a merged-pull-request list of a declared repository could not be read)`];
  const unread = summary.unknown === 0 ? "" : `; ${summary.unknown} could not be read (unknown, not counted)`;
  return [`${label}: ${summary.count}${unread}`, ...summary.details.map((line) => `  - ${line}`)];
}

/**
 * THE REMOVALS CLAUDE CODE'S SAFETY CHECK DENIED (a11ign#4957 sixth class, class `safety-check-denied`): how many denials in how many session-days, and the first three refs, each
 * `<cwd-dir>/<session id>@<day> <command shape>`. NOT a trended number. `null` is a read nobody could make; transcripts that could not be read are named, never counted as clean.
 * A removal a person APPROVED leaves no denial, so this is a floor.
 * @param summary @returns {string[]}
 */
export function safetyDenialLines(summary: ReturnType<typeof safetyCheckDenialSummary>): string[] {
  const label = "- Removals Claude Code's safety check denied in session transcripts";
  if (summary === null) return [`${label}: ${UNKNOWN} (no transcript directory could be listed)`];
  const first = summary.count === 0 ? "" : `; first: ${summary.first.join(", ")}`;
  const unread = summary.unreadable === 0 ? "" : `; ${summary.unreadable} transcripts could not be read (unknown, not counted)`;
  return [`${label}: ${summary.denials} in ${summary.count} session-days${first}${unread}`];
}

/**
 * THE PAUSE LINE, the one line on the Claude allowance, printed first so no figure below it is read as an org failure by mistake: how long Claude work
 * was held in the window, or `not paused`, or `unknown` when `account-limit.ndjson` could not be read (a pause cannot then be ruled out).
 * @param pause @returns {string}
 */
export function pauseLine(pause: PauseReading | null): string {
  if (pause === null) return `Claude work pause: ${UNKNOWN} (${ACCOUNT_LIMIT_LOG} could not be read, so a pause cannot be ruled out and the idle figures are not corrected for one)`;
  if (pause.intervals.length === 0) return "Claude work pause: not paused";
  const minutes = pause.intervals.reduce((sum, { from, to }) => sum + (to - from), 0) / 60000;
  const minute = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;
  return `Claude work paused ${duration(minutes)} of 24h (${minute(pause.intervals[0].from)} to ${minute(pause.intervals[pause.intervals.length - 1].to)})`;
}

/**
 * THE RETRO READS LINE (agent-org#1081): the reads a due tick made, by class, with the seconds each class took, and the notes the memory earns: a repository read in
 * full, and a memory that was missing or unreadable. The journal keeps one per due tick, so the cost before and after the memory is in the record.
 */
export function retroReadsLine(memory: RetroReads): string {
  const part = (kind: ReadClass, label: string) => `${label} ${RETRO_TALLY[kind].n} in ${(RETRO_TALLY[kind].ms / MS_PER_SECOND).toFixed(1)} s`;
  const notes = [
    memory.unreadable ? "the state entry is missing or unreadable, so the merged lists and acceptance contents are read in full" : null,
    memory.fullReads.length > 0 ? `read in full, the mark missing or unreadable: ${[...new Set(memory.fullReads)].join(", ")}` : null,
  ].filter((note): note is string => note !== null);
  return `RETRO READS: ${part("pages", "pages")}, ${part("lists", "lists")}, ${part("contents", "acceptance contents")}${notes.map((note) => `; ${note}`).join("")}`;
}

/** A reading that could not be kept must not stop the offer: the report is still true, and tomorrow's comparison says `no baseline` rather than guessing. */
export function keepReading(record: typeof recordReading, reading: Parameters<typeof recordReading>[0], log: (line: string) => void) {
  const recorded = attempt(() => {
    if (record(reading) === "not recorded") log(`org-retro: ${READINGS_FILE} could not be read, so today's reading was not recorded.\n`);
  });
  if (recorded.ok) return;
  const thrown = recorded.error as { message?: unknown } | null | undefined;
  log(`org-retro: today's reading was not recorded (${String(thrown?.message ?? thrown).split("\n")[0]}).\n`);
}

/**
 * APPENDS TODAY'S READING, ONCE PER UTC DATE: the offer repeats every tick until the wake delivers it, and the first reading of the date is the one
 * kept. A readings file that is `unreadable` (the disk would not let us read it, or nothing in it parses) is left alone rather than appended to blind: a valid line added to
 * corrupt content would make the file read as a baseline and mask the corruption (reviewer, #2985).
 * @returns
 */
export function recordReading({ stateDir, date, numbers, mergedRepositories }: { stateDir: string; date: string; numbers: Record<string, number | null>; mergedRepositories?: string[]; }): "recorded" | "already recorded" | "not recorded" {
  const path = join(stateDir, READINGS_FILE);
  const existing = readReadings(path);
  if (existing.status === "unreadable") return "not recorded"; // an I/O error or a file where no line reads: appending would turn corruption into a baseline
  if (existing.entries.some((e) => e.date === date)) return "already recorded";
  const lead = existing.text === "" || existing.text.endsWith("\n") ? "" : "\n";
  appendFileSync(path, `${lead}${JSON.stringify({ date, numbers, mergedRepositories })}\n`);
  return "recorded";
}
