/**
 * The text of the daily retrospective: each number and each line the report prints, with its verdict against the previous reading.
 * It reads a built report and writes nothing, so the gate's offer and `org-retro`'s own print say the same words.
 */
import { ACCOUNT_LIMIT_LOG } from "../accounts/account-limit.ts";
import { ledgerLine as handFixLine } from "../failures/hand-fix-ledger.ts";
import { correctionsLine } from "../decisions/found-by-chairman.ts";
import { BLOCKING_FILE } from "../blocking-impact.ts";
import { renderDora, doraDeclarations } from "../readings/dora.ts";
import { unwaitedLines } from "../unwaited-stock-rows.ts";
import { untieredLines } from "../untiered-ready-rows.ts";
import { underspecifiedLines } from "../specs/spec-lint.ts";
import { IDLE_CLAIM_INCIDENT_MINUTES, incidentSummary } from "../claims/idle-claim-incident.ts";
import { MERGED_ROW_OPEN_MINUTES, mergedRowOpenSummary } from "../failures/merged-row-open-incident.ts";
import { INERT_OPTION_MINUTES, inertOptionSummary } from "../failures/inert-option-incident.ts";
import { safetyCheckDenialSummary } from "../failures/safety-check-denial-incident.ts";
import { NUMBERS, PAUSED_SHARE, READINGS_FILE, buildReport, counted, emergencyPriorityLines, previousReading, redPrStats, specLintRefusedLines, verdictFor } from "./journal-stats-and-verdicts.ts";
import type { SharedFailures } from "./shared-failure-reading.types.ts";
import { MERGED_READ_LIMIT, MS_PER_SECOND, RETRO_TALLY, TICK_MINUTES, UNKNOWN, duration } from "./retro-window-and-journal-patterns.ts";
import type { IdleClaimedHours, PauseReading } from "./retro-window-and-journal-patterns.types.ts";
import type { ReadClass, RetroReads } from "./retro-read-seams.types.ts";
import type { CompareOptions } from "./retro-report-text.types.ts";

/** @param n @returns {string} */
const shown = (n: number | null): string => (n === null ? UNKNOWN : grouped(n));

/** @param n @returns {string} `12,345` */
function grouped(n: number): string {
  return n.toLocaleString("en-US");
}

/** How many refs the shared-failure lines name, as the safety-denial line does. */
const SHARED_FIRST_REFS = 3;

export function renderReport(report: ReturnType<typeof buildReport>): string {
  const from = new Date(report.window.since).toISOString();
  const to = new Date(report.window.until).toISOString();
  return [`ORG RETROSPECTIVE ${report.date} -- the 24 hours ${from} to ${to}`, "", pauseLine(report.pause), "",
    ...mergedLines(report), ...stallLines(report), ...journalDerivedLines(report), ...redLines(report.red), ...blockingLines(report.blocking), ...circularWaitLines(report.circularWaits), ...idleClaimLines(report.idleClaims), ...idleClaimedHoursLines(report.idleClaimedHours), ...mergedRowOpenLines(report.mergedRowOpen), ...inertOptionLines(report.inertOptions), ...safetyDenialLines(report.safetyDenials), ...sharedFailureLines(report.sharedFailures), ...spendLines(report), ...unwaitedLines(report.unwaited), ...untieredLines(report.untiered), ...underspecifiedLines(report.underspecified ?? null), ...specLintRefusedLines(report.specLintRefused), ...emergencyPriorityLines(report.emergencyPriority), ...doraLines(report.dora), ...trendLines(report), ""].join("\n");
}

/**
 * @param report @returns {string[]}
 * @param report.numbers the numbers
 * @param report.previous the previous
 * @param report.dora the dora
 * @param report.pause the pause
 */
function trendLines({ numbers, previous, dora, pause }: ReturnType<typeof buildReport>): string[] {
  const against = previous.status === "read" ? `the previous reading, ${previous.date}` : (previous.status === "none" ? "the previous reading (none yet)" : `the previous reading (${UNKNOWN}: ${READINGS_FILE} could not be read)`);
  const lines = compareReadings(numbers, previous, { declarations: doraDeclarations(dora ?? null), pause }).map((comparison) => {
    if (comparison.verdict === "undefined") return `- ${comparison.label}: undefined (nothing to measure today; not 0)`;
    if (comparison.verdict === "undeclared") return `- ${comparison.label}: NO DIRECTION DECLARED -- a defect in org-retro.ts's NUMBERS table, not a reading (now ${shown(comparison.current)})`;
    const was = comparison.previous === null || previous.status !== "read" ? "" : `, previous ${shown(comparison.previous)} on ${previous.date}${comparison.delta === null ? "" : `, delta ${comparison.delta > 0 ? "+" : ""}${grouped(comparison.delta)}`}`;
    return `- ${comparison.label}: ${comparison.verdict} (now ${shown(comparison.current)}${was})`;
  });
  return ["", `Against ${against}:`, ...lines];
}

/** The options of a comparison that is told nothing: no declared figure, and the Claude pause unknown. */
const NO_PAUSE_OPTIONS: CompareOptions = { pause: null };

/**
 * `NUMBERS` is the one table that says what each number is and which way is better, so a number with no declared direction is printed as a defect, not a reading.
 * Each number the report holds against the previous reading. The population is the REPORT's own `numbers`, so a number with no declared direction
 * is found here, in the report, and printed as a defect. `declarations` are the numbers whose direction is decided at run time: the DORA metrics
 * of the repositories the project declares (`dora.ts`'s own table), each of which may be `undefinedToday`.
 * @param numbers the report's own numbers
 * @param previous the previous reading each number is held against
 * `pause` (from `pauseOf`) turns a `worse` into `paused` when the pause covers more than half of either window; `null` (unknown) leaves every verdict as it was.
 * @param options the declarations and the pause; the object may be left out, and `pause` is `null` when it is unknown
 * @param options.declarations
 * @param options.pause
 */
export function compareReadings(numbers: Record<string, number | null>, previous: ReturnType<typeof previousReading>, { declarations = [], pause }: CompareOptions = NO_PAUSE_OPTIONS) {
  return Object.entries(numbers).map(([id, current]) => {
    const declared = NUMBERS.find((n) => n.id === id) ?? declarations.find((n) => n.id === id);
    const before = previous.status === "read" ? (previous.numbers[id] ?? null) : null;
    const direct = declared === undefined ? ("undeclared" as const)
      : ("undefinedToday" in declared && declared.undefinedToday ? ("undefined" as const) : verdictFor({ better: declared.better, previous, id, current }));
    const isPausedDay = pause !== null && (pause.current > PAUSED_SHARE || pause.previous > PAUSED_SHARE);
    const verdict = direct === "worse" && isPausedDay ? ("paused" as const) : direct;
    const delta = current === null || before === null ? null : current - before;
    return { id, label: declared?.label ?? id, current, previous: before, delta, verdict };
  });
}

/**
 * @param report @returns {string[]}
 * @param report.merged the merged
 * @param report.mergedRepositories the mergedRepositories
 */
function mergedLines({ merged, mergedRepositories, ...rest }: ReturnType<typeof buildReport>): string[] {
  const isSeveral = (mergedRepositories?.length ?? 0) > 1;
  const perRepository = isSeveral ? [`  per repository: ${mergedRepositories?.map((r) => `${r.repo} ${r.count === null ? UNKNOWN : r.count}`).join(", ")}`] : [];
  if (merged === null) {
    const why = isSeveral ? unreadReasons(mergedRepositories) : "the merged-PR list could not be read";
    return [`- PRs merged: ${UNKNOWN} (${why})`, ...perRepository, ...definitionLines({ merged, mergedRepositories, ...rest })];
  }
  const median = merged.medianMinutes === null ? "no merge to take a median of" : `median open-to-merge ${duration(merged.medianMinutes)}`;
  const across = isSeveral ? ` across ${mergedRepositories?.length} repositories` : "";
  return [`- PRs merged: ${merged.count}${across}; ${median}`, ...perRepository, ...definitionLines({ merged, mergedRepositories, ...rest })];
}

/**
 * THE COUNT'S DEFINITION CHANGED (#3593): through 2026-10-04 it was the primary repository alone. The first reading after the change prints the old and the new
 * figure, so that a day's "worse" is not read across a change of definition. It ends itself: today's reading records the repositories it counted, and a previous
 * reading that holds them is one taken the new way.
 * @param report @returns {string[]}
 * @param report.mergedRepositories the mergedRepositories
 * @param report.merged the merged
 * @param report.mergedPrimaryOnly the mergedPrimaryOnly
 * @param report.previous the previous
 */
function definitionLines({ mergedRepositories, merged, mergedPrimaryOnly, previous }: ReturnType<typeof buildReport>): string[] {
  const isUnusablePrevious = previous.status !== "read" || previous.mergedRepositories !== undefined || (mergedRepositories?.length ?? 0) < 2;
  if (isUnusablePrevious) return [];
  return [`- PRs merged CHANGED DEFINITION: through ${previous.date} it counted ${mergedRepositories?.[0].repo} only (previous reading ${shown(previous.numbers.prsMerged ?? null)}); `
    + `this reading counts every declared repository (${shown(merged?.count ?? null)}); read the old way this window is ${shown(mergedPrimaryOnly?.count ?? null)}. `
    + "The \"PRs merged\" and \"Tokens per merged PR\" verdicts below compare across the change and are not a trend."];
}

/** @param repositories @returns {string} why each repository that was not read was not */
function unreadReasons(repositories: ReturnType<typeof buildReport>["mergedRepositories"] = []): string {
  return repositories.filter((r) => r.count === null)
    .map((r) => (r.limitHit ? `${r.repo} hit the ${grouped(MERGED_READ_LIMIT)}-PR read limit` : `${r.repo} could not be read`)).join("; ");
}

/**
 * THE STALL LINE: a window in which NOTHING MERGED is a stall whatever else the numbers say, and the idle minutes beside it say how
 * much claimable work waited through it. Printed only for a window that READ as zero merges: an unreadable list is `unknown` above
 * and is never a stall (#1286). The 2026-10-01 window is the positive control: zero merges while #2824 was refused for 211 ticks.
 * @param report @returns {string[]}
 * @param report.merged the merged
 * @param report.idle the idle
 */
function stallLines({ merged, idle }: ReturnType<typeof buildReport>): string[] {
  if (merged === null || merged.count > 0) return [];
  const waited = idle !== null && idle.idleMinutes > 0 ? `; a claimable row waited ${idle.idleMinutes} idle minutes through it` : "";
  return [`- STALL: no PR merged in the window${waited}`];
}

/** @param red @returns {string[]} */
function redLines(red: ReturnType<typeof buildReport>["red"]): string[] {
  if (red === null) return [`- Red PRs now: ${UNKNOWN} (the open-PR list could not be read)`];
  const broken = red.count === 0 || red.oldest === null ? "- Red PRs now: 0"
    : `- Red PRs now: ${red.count}; age median ${duration(red.medianMinutes ?? 0)}, max ${duration(red.oldest.minutes)} (#${red.oldest.number})`;
  return [broken, ...heldLines(red.held)];
}

/**
 * A PR red ONLY because it carries a hold is not a breakage, and is never silently dropped either: it is named here with its holder and for how
 * long it has been held red. Printed only when there is one, so an ordinary day's report does not grow a line of zeros.
 * @param held @returns {string[]}
 */
function heldLines(held: NonNullable<ReturnType<typeof redPrStats>>["held"]): string[] {
  if (held.length === 0) return [];
  const each = held.map((h) => `#${h.number} (${h.holders.join(", ")}${h.minutes === null ? "" : `, red ${duration(h.minutes)}`})`);
  return [`- Red PRs held on purpose (not counted above): ${held.length}: ${each.join("; ")}`];
}

/** @param report @returns {string[]} */
const UNREAD_JOURNAL = `${UNKNOWN} (the tick journal could not be read)`;
const UNREAD_LEDGER = `${UNKNOWN} (the wake ledger could not be read)`;

function journalDerivedLines(report: ReturnType<typeof buildReport>): string[] {
  const { idle, releases, stalls } = report;
  return [
    idle === null ? `- Idle minutes while a claimable row existed: ${UNREAD_JOURNAL}`
      : `- Idle minutes while a claimable row existed: ${idle.idleMinutes} (${idle.ticksWithIdleOffer} of ${idle.ticks} ticks offered a Ready row nobody could take; inferred from the journal at ${TICK_MINUTES} min a tick, a floor${idle.pausedIdleMinutes > 0 ? `; ${idle.pausedIdleMinutes} min in the pause, excluded` : ""})`,
    stalls === null ? `- Stalls (org-stalled wakes): ${UNREAD_LEDGER}` : `- Stalls (org-stalled wakes): ${stalls.orgStalled}; claim-stalled wakes: ${stalls.claimStalled}`,
    releases === null ? `- Claim-stall voidings (claims that stopped moving: stalled, gone): ${UNREAD_JOURNAL}`
      : `- Claim-stall voidings (claims that stopped moving: stalled, gone): ${releases.voided} (${counted(releases.byReason)}); other releases, not voidings: ${counted(releases.otherReleases)}`,
    stalls === null ? `- org-health offers by signal: ${UNREAD_LEDGER}` : `- org-health offers by signal: ${counted(stalls.healthBySignal)}`,
  ];
}

/**
 * The hand-fix line is `ledgerLine`'s own text, wording and all: it says the window, the target, the trend and what was left out.
 * @param report @returns {string[]}
 * @param report.tokens the tokens
 * @param report.merged the merged
 * @param report.handFixes the handFixes
 * @param report.corrections the corrections
 */
function spendLines({ tokens, merged, handFixes, corrections }: ReturnType<typeof buildReport>): string[] {
  const handFix = handFixes === null ? `- HAND FIXES: ${UNKNOWN} (the hand-fix ledger could not be run)` : `- ${handFixLine(handFixes)}`;
  const chairman = `- ${correctionsLine(corrections)}`;
  if (tokens === null) return [`- Tokens per merged PR: ${UNKNOWN} (no transcript could be read)`, handFix, chairman];
  const perPr = merged === null ? UNKNOWN : (merged.count === 0 ? "n/a, no PR merged" : grouped(Math.round(tokens.total / merged.count)));
  return [`- Tokens per merged PR: ${perPr} (${grouped(tokens.total)} tokens over ${grouped(tokens.turns)} turns; the transcripts' own usage fields via token-audit.ts, cache reads included)`,
    handFix, chairman];
}

/** @param report @returns {string[]} nothing when no DORA read was asked for; `unknown` when it was refused */
function doraLines(report: ReturnType<typeof buildReport>["dora"]): string[] {
  if (report === undefined) return [];
  if (report === null) return ["", `DORA: ${UNKNOWN} (the declaration or the DORA reader could not be read)`];
  return ["", ...renderDora(report)];
}

/** @param blocking @returns {string[]} */
function blockingLines(blocking: ReturnType<typeof buildReport>["blocking"]): string[] {
  if (blocking === undefined) return [`- Top blocker: ${UNKNOWN} (${BLOCKING_FILE} could not be read, so "nothing was shelved" cannot be said)`];
  if (blocking === null) return ["- Top blocker: none (nothing was shelved behind a claim in the window)"];
  const row = blocking.row === null ? "" : ` holding #${blocking.row}`;
  return [`- Top blocker: ${blocking.holder}${row}; shelved up to ${blocking.rows} rows for ${duration(blocking.minutes)} (${grouped(Math.round(blocking.rowMinutes))} row-minutes; measured from the gate's per-tick count)`];
}

/** @param circularWaits @returns {string[]} */
function circularWaitLines(circularWaits: ReturnType<typeof buildReport>["circularWaits"]): string[] {
  if (circularWaits === undefined) return [`- Circular waits: ${UNKNOWN} (${BLOCKING_FILE} could not be read, so "no cycle was found" cannot be said)`];
  if (circularWaits.found === 0) return ["- Circular waits: 0 found"];
  const longest = Math.max(...circularWaits.standing.map((c) => c.minutes), ...circularWaits.broken.map((c) => c.minutes));
  return [`- Circular waits: ${circularWaits.found} found (${circularWaits.broken.length} broken, longest ${longest} minutes; ${circularWaits.standing.length} standing)`];
}

/**
 * THE WORKER-HOURS IDLE ON A CLAIMED ROW (#4957): the number, and how it was read, so a reader can set it beside a hand count. `null` is a population nobody could read.
 * @param reading @returns {string[]}
 */
function idleClaimedHoursLines(reading: IdleClaimedHours | null): string[] {
  const label = "- Worker-hours idle on a claimed row with no declaration";
  if (reading === null) return [`${label}: ${UNKNOWN} (a declared tracker, a repository's open pull requests or the worker declarations could not be read)`];
  const undated = reading.undated.length === 0 ? "" : `; not counted, claim undated: ${reading.undated.join(", ")}`;
  return [`${label}: ${reading.hours} (${reading.idleClaims} of ${reading.claims} claimed rows across every declared tracker; a floor, read now from each holder's claim, open pull requests and last declaration${undated})`];
}

/**
 * THE CLAIMS THAT WERE NOT FINISHING (#4642, class `row-not-finishable`): the count and the first three refs. `null` is a population nobody could read.
 * @param summary @returns {string[]}
 */
function idleClaimLines(summary: ReturnType<typeof incidentSummary>): string[] {
  if (summary === null) return [`- Claims idle past ${IDLE_CLAIM_INCIDENT_MINUTES} minutes with no open PR or nothing pending on it: ${UNKNOWN} (the claim memory, the herdr listing or the open-PR list could not be read)`];
  const first = summary.count === 0 ? "" : `; first: ${summary.first.join(", ")}`;
  return [`- Claims idle past ${IDLE_CLAIM_INCIDENT_MINUTES} minutes with no open PR or nothing pending on it: ${summary.count}${first}`];
}

/**
 * THE ROWS LEFT OPEN AFTER THEIR DELIVERABLE MERGED (#4769, class `row-not-finishable`): the count and the first three refs. `null` is a population nobody could read.
 * @param summary @returns {string[]}
 */
function mergedRowOpenLines(summary: ReturnType<typeof mergedRowOpenSummary>): string[] {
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
function inertOptionLines(summary: ReturnType<typeof inertOptionSummary>): string[] {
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
function safetyDenialLines(summary: ReturnType<typeof safetyCheckDenialSummary>): string[] {
  const label = "- Removals Claude Code's safety check denied in session transcripts";
  if (summary === null) return [`${label}: ${UNKNOWN} (no transcript directory could be listed)`];
  const first = summary.count === 0 ? "" : `; first: ${summary.first.join(", ")}`;
  const unread = summary.unreadable === 0 ? "" : `; ${summary.unreadable} transcripts could not be read (unknown, not counted)`;
  return [`${label}: ${summary.denials} in ${summary.count} session-days${first}${unread}`];
}

/**
 * The minute of a time in epoch ms, as a UTC stamp to the minute.
 * @param ms the time, in epoch ms
 */
const minuteAt = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;

/**
 * One part of the retro reads line: a class of read, its label, and its count and seconds.
 * @param kind the class of read
 * @param label the part's label
 */
const partAt = (kind: ReadClass, label: string) => `${label} ${RETRO_TALLY[kind].n} in ${(RETRO_TALLY[kind].ms / MS_PER_SECOND).toFixed(1)} s`;

/**
 * THE SHARED-FAILURE COUNTS (agent-org#997): red PRs the gate held for a shared-failure incident and then released, and incident rows closed as "not the same failure",
 * each with its first refs. `null` in either is a read nobody made or that was refused, and says `unknown`, never 0.
 * @param shared @returns {string[]}
 */
function sharedFailureLines(shared: SharedFailures): string[] {
  const wakes = "- Red PRs a shared-failure incident held and then released (24h)";
  const closed = "- Shared-failure incidents closed as \"not the same failure\" (24h)";
  return [
    sharedLine(wakes, shared.wakes?.map(({ subject }) => subject) ?? null, "the journal could not be read"),
    sharedLine(closed, shared.notSameFailure?.map(({ number }) => `#${number}`) ?? null, "the closed shared-failure rows could not be read"),
  ];
}

/**
 * One line of the shared-failure section: its label, its items (`null` when the read was refused), and why an unread one is unknown.
 * @param label the line's label
 * @param items the items, or `null` when the read was refused
 * @param unknownWhy why an unread line is unknown
 */
function sharedLine(label: string, items: string[] | null, unknownWhy: string): string {
  if (items === null) return `${label}: ${UNKNOWN} (${unknownWhy})`;
  return `${label}: ${items.length}${items.length === 0 ? "" : `; first: ${items.slice(0, SHARED_FIRST_REFS).join(", ")}`}`;
}

/**
 * THE PAUSE LINE, the one line on the Claude allowance, printed first so no figure below it is read as an org failure by mistake: how long Claude work
 * was held in the window, or `not paused`, or `unknown` when `account-limit.ndjson` could not be read (a pause cannot then be ruled out).
 * @param pause @returns {string}
 */
function pauseLine(pause: PauseReading | null): string {
  if (pause === null) return `Claude work pause: ${UNKNOWN} (${ACCOUNT_LIMIT_LOG} could not be read, so a pause cannot be ruled out and the idle figures are not corrected for one)`;
  if (pause.intervals.length === 0) return "Claude work pause: not paused";
  const minutes = pause.intervals.reduce((sum, { from, to }) => sum + (to - from), 0) / 60000;
  const last = pause.intervals.at(-1);
  return `Claude work paused ${duration(minutes)} of 24h (${minuteAt(pause.intervals[0].from)} to ${minuteAt(last?.to ?? 0)})`;
}

/**
 * THE RETRO READS LINE (agent-org#1081): the reads a due tick made, by class, with the seconds each class took, and the notes the memory earns: a repository read in
 * full, and a memory that was missing or unreadable. The journal keeps one per due tick, so the cost before and after the memory is in the record.
 * @param memory the reads the due tick made
 */
export function retroReadsLine(memory: RetroReads): string {
  const notes = [
    memory.unreadable ? "the state entry is missing or unreadable, so the merged lists and acceptance contents are read in full" : null,
    memory.fullReads.length > 0 ? `read in full, the mark missing or unreadable: ${[...new Set(memory.fullReads)].join(", ")}` : null,
  ].filter((note): note is string => note !== null);
  return `RETRO READS: ${partAt("pages", "pages")}, ${partAt("lists", "lists")}, ${partAt("contents", "acceptance contents")}${notes.map((note) => `; ${note}`).join("")}`;
}
