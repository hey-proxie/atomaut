#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: org-retro -- the last 24 hours of the org, as numbers, for `ceo`'s daily retrospective (#2938).
/**
 * A LEAF with relative imports only: `work-gate.ts` imports this file and runs before any `pnpm install` or build.
 * A refused read is `unknown`, never 0: a list that could not be read would report the org's health as good by absence.
 */
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stateEntryPath } from "./host/host-config.ts";
import { READY_LABEL } from "./claims/claim-labels.ts";
import { refuseUnknownFlags, flagValue } from "./lib/cli-flags.ts";
import { FAILURE_LEDGER_FILE, recordFailures } from "./failures/failure-ledger.ts";
import { incidentEvents } from "./claims/idle-claim-incident.ts";
import { safetyCheckDenialEvents } from "./failures/safety-check-denial-incident.ts";
import { inertOptionEvents } from "./failures/inert-option-incident.ts";
import { mergedRowOpenEvents } from "./failures/merged-row-open-incident.ts";
import { homeProjectDeclaration } from "./project/project-config.ts";
import { untieredReadyRows, ghReadyReader, untieredOffer, untieredSweepKey, parseUntieredMemory, UNTIERED_MEMORY_FILE, type UntieredRow } from "./untiered-ready-rows.ts";
import { HAIKU_TIER_LABEL } from "./worker-profile.ts";
import { READINGS_FILE, buildReport, ledgerEntries, readAll, readReadings, retroClasses, sharedFailureEvents } from "./org-retro/journal-stats-and-verdicts.ts";
import { attempt } from "./lib/attempt.ts";
import { MS_PER_SECOND, RETRO_CAUSE, RETRO_TALLY, attemptDora, freshRetroReads, readText, utcDate } from "./org-retro/retro-window-and-journal-patterns.ts";
import type { ClassBudget, ReadClass, RetroReads } from "./org-retro/retro-read-seams.types.ts";
import { renderReport, retroReadsLine } from "./org-retro/retro-report-text.ts";
export { compareReadings, renderReport, retroReadsLine } from "./org-retro/retro-report-text.ts";
import { keepReadings, resumableDora } from "./org-retro/dora-reading-cache.ts";
export { cachedDora, DORA_CACHE_FILE, DORA_TICK_BUDGET_MS, resumableDora } from "./org-retro/dora-reading-cache.ts";

/**
 * The report as the text `ceo` is handed and posts on #928.
 * @param {ReturnType<typeof buildReport>} report @returns {string}
 */

/**
 * THE INSTRUCTION `ceo` IS ORDERED TO FOLLOW, also written into `.agent-org/roles/ceo.md`'s `## The daily retrospective`
 * section (a test pins both to the same words).
 */
export const CLASS_FIX_INSTRUCTION = "For each number worse than yesterday's, or beyond a bound you state, find the CLASS and file a `" + READY_LABEL + "` row for the class fix "
  + "whose Acceptance is a test that covers the class and not the instance: a population derived from the tree or the API, with a "
  + "positive control (#2912 fixed \"a closed row names the session\" and left every PR with no row falling back to `product-manager`).";

/** The sentence the order carries after `CLASS_FIX_INSTRUCTION`: a `paused` number is the allowance's pause, not an org defect (#1429). */
export const PAUSED_NUMBER_INSTRUCTION = "A number marked `paused` is not a class to file a row for: the Claude allowance was paused, so no org defect caused it.";

/** Where the reading and every filed row are posted: #928, the RECORD. */
export const RETRO_DESTINATION = "#928";

export const RETRO_READS_FILE = "retro-reads-cache.json";

/** THE RETRO READ'S OWN WALL PER TICK (agent-org#1089): well under `GATE_BUDGET_MS`, and the same shape as `DORA_TICK_BUDGET_MS`. A class that starts past it waits for the next tick. */
export const RETRO_TICK_BUDGET_MS = 60 * 1000;

/** The day's classes already read, kept between ticks (`RETRO_CLASSES_FILE`), keyed by UTC date like the DORA cache. */
export const RETRO_CLASSES_FILE = "retro-read-classes.json";

/** What a budgeted tick left: the class it stopped before, the classes read so far (of this day), and the seconds this tick spent. */
export type ClassPending = { stopped: string; read: number; of: number; elapsedMs: number; /** Set when the class stopped INSIDE itself: the items it read of all it reached. */ files?: { read: number; of: number; }; };

/**
 * THE GATE'S WHOLE CONTACT WITH THIS FILE: the retrospective's order if today's is still owed, and the untiered-ready sweep's if it is. NEVER THROWS: a broken
 * report must not stop the orders behind it, and it says so on stderr rather than offering a half-built one. The ledger is read
 * BEFORE the report, so a day already delivered costs one file read and not the day of PR, journal and transcript reads.
 * THE ONLY WRITER OF THE READINGS FILE (`main` below never writes): offering the retrospective IS recording today's reading.
 * Optimising the org is a scheduled duty, and the schedule is a gate cause, not a cron: a wall-clock event is the one legitimate timer, and the tick was never the defect, the tick being a model turn was.
 * The offer carries its numbers already computed, so `ceo` is woken with the answer and does not go and look.
 * @param seams the gate's seams, all optional
 * @param seams.now the time of this tick, in epoch ms
 * @param seams.stateDir the state directory
 * @param seams.log writes a line to stderr
 * @param seams.read reads the report's inputs, or says what is still pending
 * @param seams.readLedger reads the wake ledger's text, `null` when unreadable
 * @param seams.record files today's reading
 * @param seams.readUntiered reads the untiered ready rows, `null` when unreadable
 */
export function retrospectiveTick({ now = Date.now(), stateDir = stateEntryPath(""), log = (line) => process.stderr.write(line),
  read = (where) => readWhenDoraIsRead(where),
  readLedger = (dir) => readText(`${dir}/wake-ledger`), record = recordReading,
  readUntiered = () => untieredReadyRows({ trackers: homeProjectDeclaration().tracker.map((tracker) => ghReadyReader(tracker)) }) }: {
        now?: number; stateDir?: string; log?: (line: string) => void; read?: (where: Parameters<typeof retroClasses>[0]) => Parameters<typeof buildReport>[0] | { doraPending: Extract<ReturnType<typeof resumableDora>, { complete: false; }>; } | { classPending: ClassPending; }; readLedger?: (stateDir: string) => string | null;
        record?: typeof recordReading; readUntiered?: () => ReturnType<typeof untieredReadyRows> | null;
    } = {}): (ReturnType<typeof retrospectiveOrder> | ReturnType<typeof untieredSweepOrder>)[] {
  return [...dailyRetrospective({ now, stateDir, log, read, readLedger, record }), ...untieredSweepTick({ stateDir, log, readUntiered })];
}
/**
 * THE ORDER THE GATE HANDS `product-manager` for the untiered-ready sweep (a11ign/agent-org#636): the count of `ready` rows with no tier decision was above zero on two
 * consecutive ticks. It names every row and carries the answer, so the session decides rather than re-derives. A JUDGMENT cause, discriminated on the sorted rows: the same stock is
 * the same `causeKey`, one question, and a stock that changed is a new one.
 * Its cause is a literal, which `worker-profile.test.ts` finds by scanning for `cause: "<name>"`.
 * @param rows the rows to name, sorted (`untieredOffer`'s)
 */
export function untieredSweepOrder(rows: UntieredRow[]) {
  const key = untieredSweepKey(rows);
  return {
    session: "product-manager",
    cause: "ready-rows-untiered",
    subject: "ready-rows",
    discriminator: key,
    prompt: untieredSweepPrompt(rows),
    causeKey: `product-manager/ready-rows-untiered/${key}`,
  };
}

function untieredSweepPrompt(rows: UntieredRow[]): string {
  return `${rows.length} \`${READY_LABEL}\` row(s) have made NO tier decision, and the count has been above zero on two consecutive ticks:\n`
      + rows.map((r) => `  ${r.name} ${r.title}`).join("\n") + "\n"
      + `The chairman's direction is that every mechanical row with a machine-checkable Acceptance is \`${HAIKU_TIER_LABEL}\`, rows already ready and not yet claimed included. `
      + `For each row above: put \`${HAIKU_TIER_LABEL}\` on it if it is mechanical and its Acceptance is machine-checkable, or write a line opening \`Tier: sonnet -- <reason>\` `
      + "(in the body or a comment, outside a code fence, with a reason) on the others. The decision is a field, not a sentence: a row with neither is counted again. "
      + "THIS ORDER DOES NOT TIER THE ROWS FOR YOU: which tier a row deserves is yours. It returns unchanged while the same rows are untiered, and as a new question when the set changes.";
}

/**
 * THE UNTIERED-READY SWEEP, once per gate tick (a11ign/agent-org#636): the order to `product-manager` when `untieredReadyRows` is `read` with a count above zero on this tick and
 * on the one before. THE PREVIOUS TICK'S COUNT IS KEPT IN THE STATE DIR (`UNTIERED_MEMORY_FILE`), written every tick and rewritten as `null` for an `unknown` one, so an unread
 * tick breaks the run. NEVER THROWS: a refused read offers nothing, and a memory that cannot be kept is a miss (the offer is one tick later), not an error.
 * It is read on every tick, because two consecutive ticks is its condition, and the retrospective is read once a day.
 * @param given the gate's seams
 * @param given.stateDir the state directory, where the previous tick's count is kept
 * @param given.log writes a line to stderr
 * @param given.readUntiered reads the untiered ready rows, `null` when unreadable
 */
function untieredSweepTick({ stateDir, log, readUntiered }: { stateDir: string; log: (line: string) => void; readUntiered: () => ReturnType<typeof untieredReadyRows> | null; }): ReturnType<typeof untieredSweepOrder>[] {
  try {
    return untieredSweepOffers({ stateDir, readUntiered });
  } catch (err: any) {
    log(`org-retro: could not read the untiered ready rows (${String(err?.message ?? err).split("\n")[0]}) -- no ready-rows-untiered order this tick.\n`);
    return [];
  }
}

function untieredSweepOffers({ stateDir, readUntiered }: { stateDir: string; readUntiered: () => ReturnType<typeof untieredReadyRows> | null; }): ReturnType<typeof untieredSweepOrder>[] {
  const path = join(stateDir, UNTIERED_MEMORY_FILE);
  const previous = parseUntieredMemory(attemptDora(() => JSON.parse(readFileSync(path, "utf8"))));
  const { rows, memory } = untieredOffer(attemptDora(readUntiered), previous);
  keepReadings(path, memory);
  return rows === null ? [] : [untieredSweepOrder(rows)];
}

/**
 * The gate's read: DORA FIRST, because it is the long one and the only one that resumes, and the others (merged lists, journal, transcripts) are not worth making on a tick
 * that cannot offer the report. `{ doraPending }` is how it says so. `dora` and `readRest` are the seams a test supplies.
 * @param where the object with `now`, `stateDir`, `memory`
 * @param where.now the number
 * @param where.stateDir the string
 * @param where.memory the RetroReads
 * @param [seams]
 * @param seams.dora `dora` and `readRest` are the seams a test supplies.
 * @param seams.readRest `dora` and `readRest` are the seams a test supplies.
 */
export function readWhenDoraIsRead(where: { now: number; stateDir: string; memory?: RetroReads; }, { dora = {}, readRest = (where) => readRetroClasses(where) }: { dora?: Partial<Parameters<typeof resumableDora>[0]>; readRest?: (where: Parameters<typeof retroClasses>[0]) => ReturnType<typeof readRetroClasses>; } = {}) {
  const progress = resumableDora({ stateDir: where.stateDir, now: where.now, ...dora });
  return progress.complete ? readRest({ ...where, readDoraReport: () => progress.report }) : { doraPending: progress };
}

/**
 * THE RETRO'S READ, CUT INTO TICKS (agent-org#1089). Each class is read in order, and a class is not started once `budgetMs` has passed in this tick (at
 * least ONE class is read per tick whatever the budget). A class that reaches an item past the budget stops INSIDE itself (`ClassBudget`): its reading is not kept as
 * read, so the next tick reads it again, and the memory answers the items this tick already read. Each class's fields are kept in the day's file as they are read, so the next tick resumes at the first unread one; the
 * memory's used keys are kept with them, so the state entry keeps the marks the earlier ticks read. The full report is offered only when EVERY class is read: until then the answer is
 * `{ classPending }`. `budgetMs` and `clock` are the seams a test supplies.
 * @param where the state directory, the time and the memory the classes read from
 * @param options the budget and clock seams
 * @param options.budgetMs the wall, in ms, this tick may spend before it starts no further class
 * @param options.clock the time, in epoch ms
 */
export function readRetroClasses(where: Parameters<typeof retroClasses>[0], { budgetMs = RETRO_TICK_BUDGET_MS, clock = Date.now }: { budgetMs?: number; clock?: () => number; } = {}): Parameters<typeof buildReport>[0] | { classPending: ClassPending; } {
  const day = dayOf(where, { budgetMs, clock });
  const tick = new ClassTick(day);
  for (const cls of day.classes) {
    const pending = tick.readNext(cls);
    if (pending) return { classPending: pending };
  }
  return Object.assign({}, ...day.classes.map((cls) => day.kept.classes[cls.name])) as Parameters<typeof buildReport>[0];
}

type RetroClass = ReturnType<typeof retroClasses>[number];

type DayClasses = {
  path: string; date: string; kept: { classes: Record<string, any>; used: string[]; }; memory: RetroReads; stateDir: string;
  classes: ReturnType<typeof retroClasses>; budgetMs: number; clock: () => number;
};

function dayOf(where: Parameters<typeof retroClasses>[0], { budgetMs, clock }: { budgetMs: number; clock: () => number; }): DayClasses {
  const memory = where.memory ?? freshRetroReads();
  const path = join(where.stateDir, RETRO_CLASSES_FILE);
  const date = utcDate(where.now);
  const kept = keptClasses(path, date);
  for (const key of kept.used) memory.used.add(key);
  const classes = retroClasses({ ...where, memory });
  return { path, date, kept, memory, stateDir: where.stateDir, classes, budgetMs, clock };
}

class ClassTick {
  private readonly day: DayClasses;
  private readonly began: number;
  private readThisTick = 0;

  constructor(day: DayClasses) {
    this.day = day;
    this.began = day.clock();
  }

  readNext(cls: RetroClass): ClassPending | undefined {
    const { kept, budgetMs } = this.day;
    if (Object.hasOwn(kept.classes, cls.name)) return undefined;
    if (this.readThisTick > 0 && this.elapsed() >= budgetMs) return this.stopBefore(cls.name);
    const budget: ClassBudget = { past: () => this.elapsed() >= budgetMs, items: 0, refused: 0 };
    this.day.memory.budget = budget;
    const reading = this.readClass(cls);
    if (budget.refused > 0) return this.stopInside(cls.name, budget);
    kept.classes[cls.name] = reading;
    this.readThisTick += 1;
    return undefined;
  }

  private readClass(cls: RetroClass): ReturnType<RetroClass["read"]> {
    try {
      return cls.read();
    } finally {
      this.day.memory.budget = undefined;
    }
  }

  private stopBefore(stopped: string): ClassPending {
    this.keep();
    return { stopped, read: this.readCount(), of: this.day.classes.length, elapsedMs: this.elapsed() };
  }

  private stopInside(stopped: string, budget: ClassBudget): ClassPending {
    this.keep();
    const files = { read: budget.items - budget.refused, of: budget.items };
    return { stopped, read: this.readCount(), of: this.day.classes.length, elapsedMs: this.elapsed(), files };
  }

  private keep() {
    keepReadings(this.day.path, { date: this.day.date, classes: this.day.kept.classes, used: [...this.day.memory.used] });
    keepRetroReads(this.day.stateDir, this.day.memory);
  }

  private readCount(): number {
    return this.day.classes.filter((other) => Object.hasOwn(this.day.kept.classes, other.name)).length;
  }

  private elapsed(): number {
    return this.day.clock() - this.began;
  }
}

/**
 * The classes read so far for `date`, and the memory keys they used. A file that cannot be read, or is for another date, is an empty day.
 * @param path the day's classes file
 * @param date the UTC date the classes must be for
 */
function keptClasses(path: string, date: string): { classes: Record<string, any>; used: string[]; } {
  const kept = attemptDora(() => JSON.parse(readFileSync(path, "utf8")));
  const usable = kept?.date === date && kept.classes !== null && typeof kept.classes === "object" && Array.isArray(kept.used);
  return usable ? { classes: kept.classes, used: kept.used } : { classes: {}, used: [] };
}

/**
 * APPENDS TODAY'S READING, ONCE PER UTC DATE: the offer repeats every tick until the wake delivers it, and the first reading of the date is the one
 * kept. A readings file that is `unreadable` (the disk would not let us read it, or nothing in it parses) is left alone rather than appended to blind: a valid line added to
 * corrupt content would make the file read as a baseline and mask the corruption (reviewer, #2985).
 * The next report reads its line as the previous reading.
 * @param given the reading to keep
 * @param given.stateDir the state directory the readings file is kept in
 * @param given.date the UTC date of the reading
 * @param given.numbers the report's numbers, by name
 * @param given.mergedRepositories the repositories the merged count covers
 */
export function recordReading({ stateDir, date, numbers, mergedRepositories }: { stateDir: string; date: string; numbers: Record<string, number | null>; mergedRepositories?: string[]; }): "recorded" | "already recorded" | "not recorded" {
  const path = join(stateDir, READINGS_FILE);
  const existing = readReadings(path);
  if (existing.status === "unreadable") return "not recorded";
  if (existing.entries.some((e) => e.date === date)) return "already recorded";
  const lead = existing.text === "" || existing.text.endsWith("\n") ? "" : "\n";
  appendFileSync(path, `${lead}${JSON.stringify({ date, numbers, mergedRepositories })}\n`);
  return "recorded";
}

/**
 * The order the gate hands `ceo`. A JUDGMENT cause, discriminated on the UTC date. Its cause is a literal: `worker-profile.test.ts` finds every cause the gate can emit by scanning for `cause: "<name>"`.
 * @param date the UTC date the retrospective is for
 * @param reportText the rendered report, as `renderReport` makes it
 */
export function retrospectiveOrder(date: string, reportText: string) {
  return {
    session: "ceo",
    cause: "org-retrospective",
    subject: "org",
    discriminator: date,
    prompt: retrospectivePrompt(date, reportText),
    causeKey: retrospectiveKey(date),
  };
}

function retrospectivePrompt(date: string, reportText: string): string {
  return `THE DAILY RETROSPECTIVE for ${date} (UTC). Optimising the org is your scheduled duty, not a thing the chairman has to ask for. `
      + "The numbers below were computed by `node packages/agent-org/src/org-retro.ts` from the GitHub, journal and ledger reads the gate "
      + "already makes; no model read a log, so do not re-derive them.\n\n"
      + `${reportText}\n${CLASS_FIX_INSTRUCTION} ${PAUSED_NUMBER_INSTRUCTION} The verdict beside each number is against the previous reading; \`no baseline\` and \`unknown\` are not good days.\n`
      + `Post the reading and every row you filed on ${RETRO_DESTINATION}. If nothing tripped, post "nothing tripped" WITH the numbers: a day with nothing to file is never silence. `
      + "An `unknown` is a source the script could not read, not a good day: say so, and file the unreadable source as the defect.";
}

/** @param date @returns {string} */
export function retrospectiveKey(date: string): string {
  return `ceo/${RETRO_CAUSE}/${date}`;
}

/** The seams the daily pass is given: the gate's time, state directory, logger, reads and the reading's writer. */
type DailyRetrospectiveSeams = { now: number; stateDir: string; log: (line: string) => void; read: (where: Parameters<typeof retroClasses>[0]) => Parameters<typeof buildReport>[0] | PendingReads; readLedger: (stateDir: string) => string | null; record: typeof recordReading; };

/** A read the budget or the DORA cache has not finished: what is still owed, and no report yet. */
type PendingReads = { doraPending: Extract<ReturnType<typeof resumableDora>, { complete: false; }>; } | { classPending: ClassPending; };

/**
 * The daily retrospective's half of `retrospectiveTick`. It keeps the memory after the build, so a tick that fails keeps the memory it started with. `recordFailures` never throws and skips an event already logged, so an episode seen on two dates is one line.
 * @param seams the gate's seams for the daily pass
 * @param seams.now the time of this tick, in epoch ms
 * @param seams.stateDir the state directory
 * @param seams.log writes a line to stderr
 * @param seams.read reads the report's inputs, or says what is still pending
 * @param seams.readLedger reads the wake ledger's text, `null` when unreadable
 * @param seams.record files today's reading
 */
function dailyRetrospective(seams: DailyRetrospectiveSeams): ReturnType<typeof retrospectiveOrder>[] {
  const { log } = seams;
  try {
    return dailyRetrospectiveOrders(seams);
  } catch (err: any) {
    log(`org-retro: could not build today's retrospective (${String(err?.message ?? err).split("\n")[0]}) -- no org-retrospective order this tick.\n`);
    return [];
  }
}

function dailyRetrospectiveOrders(seams: DailyRetrospectiveSeams): ReturnType<typeof retrospectiveOrder>[] {
  const { now, stateDir, log, read, readLedger } = seams;
  const date = retrospectiveDue(now, readLedger(stateDir));
  if (date === null) return [];
  const memory = readRetroReads(stateDir);
  resetRetroTally();
  const inputs = read({ now, stateDir, memory });
  if (isPending(inputs)) return logPendingRead(inputs, log);
  return [offerRetrospective({ seams, date, memory, inputs })];
}

function isPending(inputs: Parameters<typeof buildReport>[0] | PendingReads): inputs is PendingReads {
  return "doraPending" in inputs || "classPending" in inputs;
}

function logPendingRead(pending: PendingReads, log: (line: string) => void): ReturnType<typeof retrospectiveOrder>[] {
  log(pendingLine(pending));
  return [];
}

function pendingLine(pending: PendingReads): string {
  if (!("doraPending" in pending)) return classPendingLine(pending.classPending);
  const { read: done, of, readThisTick, elapsedMs } = pending.doraPending;
  return `org-retro: the DORA read has ${done} of ${of} repositories (${readThisTick} read this tick, ${Math.round(elapsedMs / MS_PER_SECOND)} s); no org-retrospective order until every declared repository is read.\n`;
}

function offerRetrospective({ seams, date, memory, inputs }: { seams: DailyRetrospectiveSeams; date: string; memory: RetroReads; inputs: Parameters<typeof buildReport>[0]; }): ReturnType<typeof retrospectiveOrder> {
  const { now, stateDir, log, record } = seams;
  log(`${retroReadsLine(memory)}\n`);
  const report = buildReport(inputs, now);
  keepRetroReads(stateDir, memory);
  const text = renderReport(report);
  recordEpisodes({ stateDir, now, log, inputs, report });
  keepReading(record, { stateDir, date, numbers: report.numbers, mergedRepositories: report.mergedRepositories?.map((r) => r.repo) }, log);
  return retrospectiveOrder(date, text);
}

/** Writes what THIS tick has used so far, and nothing else: a repository or file no longer read is dropped, so the state entry is bounded by the window. Only the daily pass calls it (through `keep`).
 * @param stateDir the state directory the reads file is kept in
 * @param memory the reads this tick has made
 */
export function keepRetroReads(stateDir: string, memory: RetroReads) {
  const usedOnly = <T>(entries: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(entries).filter(([key]) => memory.used.has(key)));
  keepReadings(join(stateDir, RETRO_READS_FILE), { marks: usedOnly(memory.marks), contents: usedOnly(memory.contents) });
}

function recordEpisodes({ stateDir, now, log, inputs, report }: { stateDir: string; now: number; log: (line: string) => void; inputs: Parameters<typeof buildReport>[0]; report: ReturnType<typeof buildReport>; }) {
  recordFailures({ logPath: join(stateDir, FAILURE_LEDGER_FILE), events: incidentEvents(inputs.idleClaims ?? []), now, report: (line) => log(`${line}\n`) });
  recordFailures({ logPath: join(stateDir, FAILURE_LEDGER_FILE), events: mergedRowOpenEvents(inputs.mergedRowOpen ?? []), now, report: (line) => log(`${line}\n`) });
  recordFailures({ logPath: join(stateDir, FAILURE_LEDGER_FILE), events: inertOptionEvents(inputs.inertOptions?.incidents ?? []), now, report: (line) => log(`${line}\n`) });
  recordFailures({ logPath: join(stateDir, FAILURE_LEDGER_FILE), events: safetyCheckDenialEvents(inputs.safetyDenials?.incidents ?? []), now, report: (line) => log(`${line}\n`) });
  recordFailures({ logPath: join(stateDir, FAILURE_LEDGER_FILE), events: sharedFailureEvents(report.sharedFailures), now, report: (line) => log(`${line}\n`) });
}

function classPendingLine(classPending: ClassPending): string {
  if (classPending.files) return `org-retro: ${classPending.stopped} stopped after ${classPending.files.read} of ${classPending.files.of} files; no org-retrospective order until every class is read.\n`;
  return `org-retro: read stopped at ${classPending.stopped} after ${Math.round(classPending.elapsedMs / MS_PER_SECOND)} s (${classPending.read} of ${classPending.of} classes read); no org-retrospective order until every class is read.\n`;
}

/**
 * The memory the state entry holds, or an empty one that says it is `unreadable` (a missing file is unreadable too: the first tick reads in full). The
 * returned memory writes itself as it is read (`keep`), so the daily pass's reads are kept whether or not the tick finishes.
 * @param stateDir the state directory the memory is kept in
 */
export function readRetroReads(stateDir: string): RetroReads {
  const kept = attemptDora(() => JSON.parse(readFileSync(join(stateDir, RETRO_READS_FILE), "utf8")));
  const usable = kept !== null && typeof kept === "object" && kept.marks !== null && typeof kept.marks === "object" && kept.contents !== null && typeof kept.contents === "object";
  const memory = usable ? freshRetroReads({ kept }) : freshRetroReads({ unreadable: true });
  memory.keep = () => keepRetroReads(stateDir, memory);
  return memory;
}

export function resetRetroTally() {
  for (const kind of Object.keys(RETRO_TALLY) as ReadClass[]) RETRO_TALLY[kind] = { n: 0, ms: 0 };
}

/**
 * IS TODAY'S RETROSPECTIVE STILL OWED? Answered from the wake ledger, the record of what was DELIVERED, so a retrospective the
 * wake could not deliver (`ceo` busy, a restart) is offered again next tick instead of being lost, and one delivered is never
 * offered a second time on the same UTC date. KEYED ON THE DATE: the same date is the same key for the whole day, so a key on
 * the hour would offer it twenty-four times. An unreadable ledger is not "not yet": offering blind would repeat the offer on every tick of a bad read.
 * @param now the time of this tick, in epoch ms
 * @param ledger the wake ledger's text, `null` when unreadable
 * @returns the date to offer, or `null` when it was already delivered or the ledger cannot say
 */
export function retrospectiveDue(now: number, ledger: string | null): string | null {
  if (ledger === null) return null;
  const date = utcDate(now);
  const delivered = ledgerEntries(ledger, { since: 0, until: Number.MAX_SAFE_INTEGER })
    .some((entry) => entry.marker === null && entry.key === retrospectiveKey(date));
  return delivered ? null : date;
}


/**
 * A reading that could not be kept must not stop the offer: the report is still true, and tomorrow's comparison says `no baseline` rather than guessing.
 * @param record files a reading, `recordReading` in the gate
 * @param reading the reading to keep: the date, its numbers and the merged repositories
 * @param log writes a line to stderr
 */
function keepReading(record: typeof recordReading, reading: Parameters<typeof recordReading>[0], log: (line: string) => void) {
  const recorded = attempt(() => {
    if (record(reading) === "not recorded") log(`org-retro: ${READINGS_FILE} could not be read, so today's reading was not recorded.\n`);
  });
  if (recorded.ok) return;
  const thrown = recorded.error as { message?: unknown } | null | undefined;
  log(`org-retro: today's reading was not recorded (${String(thrown?.message ?? thrown).split("\n")[0]}).\n`);
}

function main() {
  refuseUnknownFlags(["--now"], { entry: import.meta.url, command: "node packages/agent-org/src/org-retro.ts" });
  const stateDir = stateEntryPath("");
  const nowFlag = flagValue(process.argv, "now");
  const now = nowFlag === undefined ? Date.now() : Date.parse(nowFlag);
  if (!Number.isFinite(now)) {
    process.stderr.write(`org-retro: --now=${nowFlag} is not a date this can read.\n`);
    process.exit(2);
  }
  process.stdout.write(renderReport(buildReport(readAll({ now, stateDir }), now)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
