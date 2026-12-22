/**
 * Split out of `src/org-retro/journal-stats-and-verdicts.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: EmergencyPriorityReading, RELEASE_REASON_KINDS, SHARED_HOLD, circularWaitsOf, emergencyPriorityOf, idleStats, journalLines, ledgerEntries, ledgerStats, parsedFailureLedger, tickOffers, tokenStats, topBlockerOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { attempt } from "../lib/attempt.ts";
import {
  EMERGENCY_PRIORITY_NOT_HONOURED_KIND, EMERGENCY_PRIORITY_USED_KIND, parseFailureLedger,
  type FailureEntry,
} from "../failure-ledger.ts";
import {
  deadlockSummary, type DeadlockSummary, parseRecord as parseBlockingRecord, topBlocker,
  type TopBlocker,
} from "../blocking-impact.ts";
import {
  IDLE_OFFER, JOURNAL_LINE, TICK_MINUTES, TICK_START, type PausedInterval,
} from "./retro-window-and-journal-patterns.ts";

/**
 * What a `RELEASED #N (session, reason)` line's reason means for the retro (#4689). Keyed by `ReleaseRequest["why"]` in `claim-stall.ts`,
 * whose union `org-retro-release-reasons.test.ts` parses, so a reason added there without a classification here fails.
 * `voiding` is a claim that stopped moving (the holder went quiet, or its session vanished); the rest are releases that are not stalls:
 * a row finishing (`merged`), a row closed under the holder (`closed`), and a holder who declared a native edge or a date (`blocked`, `wait`).
 */
export const RELEASE_REASON_KINDS: Record<string, "voiding" | "released"> = {
  stalled: "voiding", gone: "voiding", merged: "released", closed: "released", blocked: "released", wait: "released",
};

/** The gate's `ci-shared-failure: holding N red order(s) of a shared failure: <subjects>` line (`ci-failure-class.ts`), whose subjects are space-separated. */
export const SHARED_HOLD = /^ci-shared-failure: holding \d+ red order\(s\) of a shared failure:((?: \S+)*)$/;

/**
 * The emergency-priority lines in a window (a11ign#5032, agent-org#990): `emergency-priority-used` is a label the gate HONOURED and
 * `emergency-priority-not-honoured` is a misuse. The gate writes one line per row and incident, so a DISTINCT ref is one use or one misuse, however many lines carry it.
 */
export type EmergencyPriorityReading = { used: number; notHonoured: number };

/** @returns `undefined` for a record nobody read or that does not parse (`unknown`), otherwise the cycles the daily pass counts (agent-org#930) */
export function circularWaitsOf(text: string | null | undefined, now: number): DeadlockSummary | undefined {
  if (text === null || text === undefined) return undefined;
  const summary = attempt(() => deadlockSummary(parseBlockingRecord(text), now));
  return summary.ok ? summary.value : undefined;
}

/** @returns `undefined` for a record nobody read or that does not parse (`unknown`), `null` for one that read and holds nothing shelved in the window */
export function topBlockerOf(text: string | null | undefined, now: number): TopBlocker | null | undefined {
  if (text === null || text === undefined) return undefined;
  const blocker = attempt(() => topBlocker(parseBlockingRecord(text), now));
  return blocker.ok ? blocker.value : undefined;
}

/**
 * The tick journal's lines inside the window, as `{at, message}`. A line that is not in `-o short-iso` shape is dropped, and
 * so is one that falls outside the window.
 * @param text @param {{ since: number, until: number }} window
 * @returns
 */
export function journalLines(text: string, { since, until }: { since: number; until: number; }): { at: number; message: string; }[] {
  return text.split("\n").flatMap((line) => {
    const match = JOURNAL_LINE.exec(line);
    if (match === null) return [];
    const at = Date.parse(match[1]);
    return at >= since && at <= until ? [{ at, message: match[2] }] : [];
  });
}

/**
 * IDLE MINUTES WHILE A CLAIMABLE ROW EXISTED, and what that means precisely: the ticks in which a `ready-row-unclaimed` offer
 * went `UNDELIVERED` or `DEFERRED` (the gate offered a Ready row, and no engineer was idle and allowed to take it; `DEFERRED` is the
 * wait for a seat that is merely busy, which `wake.ts` stopped counting as a fault in a11ign/a11ign#3266 and which is still idle
 * capacity beside claimable work), each counted as `TICK_MINUTES`. INFERRED FROM THE JOURNAL, NOT MEASURED PER SESSION: it says a claimable row waited through a tick, not how
 * many sessions sat idle in it -- so it is a floor on lost time, and the number to read it against is the day before.
 * A TICK STARTED INSIDE A PAUSE (`paused`, from `pausedIntervals`) is not a tick the org could have filled: the Claude allowance held the work, so
 * it is neither counted in `ticks` nor in `idleMinutes`, and its idle offers are counted apart as `pausedIdleMinutes` (excluded, and said so).
 * @param lines @param {PausedInterval[]} [paused]
 * @returns
 */
export function idleStats(lines: { at: number; message: string; }[], paused: PausedInterval[] = []): { ticksWithIdleOffer: number; idleMinutes: number; ticks: number; pausedIdleMinutes: number; } {
  const ticks = tickOffers(lines, paused);
  const open = ticks.filter((tick) => !tick.inPause);
  const idle = open.filter((tick) => tick.offeredIdle).length;
  const pausedIdle = ticks.filter((tick) => tick.inPause && tick.offeredIdle).length;
  return { ticksWithIdleOffer: idle, idleMinutes: idle * TICK_MINUTES, ticks: open.length, pausedIdleMinutes: pausedIdle * TICK_MINUTES };
}

/** Every tick `lines` start, with whether it began inside one of `paused` and whether an idle offer followed it. An offer before the first tick belongs to none. */
function tickOffers(lines: { at: number; message: string; }[], paused: PausedInterval[]): { inPause: boolean; offeredIdle: boolean; }[] {
  const ticks: { inPause: boolean; offeredIdle: boolean; }[] = [];
  for (const { at, message } of lines) {
    if (TICK_START.test(message)) ticks.push({ inPause: paused.some(({ from, to }) => at >= from && at < to), offeredIdle: false });
    else if (IDLE_OFFER.test(message) && ticks.length > 0) ticks[ticks.length - 1].offeredIdle = true;
  }
  return ticks;
}

/**
 * What the wake ledger says was DELIVERED in the window: `<epochMs>\t<causeKey>[\t...]`, with the three marker lines
 * (`RESET`, `ESCALATED`, `VOIDED`) carrying their key second. THE LEDGER'S FORMAT IS `wake.ts`'s, which this leaf cannot
 * import (`wake` imports the gate), so the shape is read here and `org-retro.test.ts` pins it with a fixture.
 * @param text @param {{ since: number, until: number }} window
 * @returns
 */
export function ledgerEntries(text: string, { since, until }: { since: number; until: number; }): { at: number; key: string; marker: string | null; }[] {
  const markers = new Set(["RESET", "ESCALATED", "VOIDED"]);
  return text.split("\n").flatMap((line) => {
    const [stamp, first, second] = line.trim().split("\t");
    const at = Number(stamp);
    const isOutsideWindow = !Number.isFinite(at) || first === undefined || at < since || at > until;
    if (isOutsideWindow) return [];
    return [markers.has(first) ? { at, key: second ?? "", marker: first } : { at, key: first, marker: null }];
  });
}

/**
 * Stalls and `org-health` offers, from the ledger: `org-stalled` and `claim-stalled` deliveries, and each `org-health` signal
 * (its causeKey is `ceo/org-health/<signal...>`, so the third segment up to its first `:` names the signal).
 * @returns
 */
export function ledgerStats(entries: { at: number; key: string; marker: string | null; }[]): { orgStalled: number; claimStalled: number; healthBySignal: Record<string, number>; } {
  let orgStalled = 0;
  let claimStalled = 0;
  const healthBySignal: Record<string, number> = {};
  for (const { key } of entries.filter((entry) => entry.marker === null)) {
    const [, cause, subject = ""] = key.split("/");
    if (cause === "org-stalled") orgStalled += 1;
    else if (cause === "claim-stalled") claimStalled += 1;
    else if (cause === "org-health") {
      const signal = subject.split(":")[0];
      healthBySignal[signal] = (healthBySignal[signal] ?? 0) + 1;
    }
  }
  return { orgStalled, claimStalled, healthBySignal };
}

/**
 * Tokens in the window, from `token-audit.ts`'s reading of the transcripts. `fresh + cacheRead + cacheWrite + output` is every
 * token the model handled; the cache split stays visible in `token-audit` itself, and a figure that dropped `cacheRead` would be
 * wrong by an order of magnitude in the flattering direction.
 * @returns
 */
export function tokenStats(turns: { at: number; fresh: number; cacheRead: number; cacheWrite: number; output: number; thinking: number; }[] | null, { since, until }: { since: number; until: number; }): { turns: number; total: number; } | null {
  if (turns === null) return null;
  const inWindow = turns.filter((t) => t.at >= since && t.at <= until);
  return { turns: inWindow.length, total: inWindow.reduce((sum, t) => sum + t.fresh + t.cacheRead + t.cacheWrite + t.output + t.thinking, 0) };
}

/** @param text @returns {FailureEntry[] | null} `null` when the ledger was not read or a line of it does not parse: a ledger read wrong is not a count */
export function parsedFailureLedger(text: string | null | undefined): FailureEntry[] | null {
  if (text === null || text === undefined) return null;
  const parsed = attempt(() => parseFailureLedger(text));
  return parsed.ok ? parsed.value : null;
}

/** @returns `null` when the ledger was not read or does not parse: a count nobody could read is not a quiet day */
export function emergencyPriorityOf(entries: FailureEntry[] | null, { since, until }: { since: number; until: number; }): EmergencyPriorityReading | null {
  if (entries === null) return null;
  const inWindow = entries.filter((entry) => entry.at >= since && entry.at <= until);
  const distinctRefs = (classKey: string) => new Set(inWindow.filter((entry) => entry.classKey === classKey).map(({ ref }) => ref)).size;
  return { used: distinctRefs(EMERGENCY_PRIORITY_USED_KIND), notHonoured: distinctRefs(EMERGENCY_PRIORITY_NOT_HONOURED_KIND) };
}
