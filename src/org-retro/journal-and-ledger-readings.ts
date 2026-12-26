/** The tick journal's and the wake ledger's lines, read into the idle, release, stall and ledger figures of the org retro. Nothing here reads a file. */
import { IDLE_OFFER, JOURNAL_LINE, RELEASE, TICK_MINUTES, TICK_START } from "./retro-window-and-journal-patterns.ts";
import type { PausedInterval } from "./retro-window-and-journal-patterns.types.ts";
import type { JournalLine, LedgerEntry, TimeWindow } from "./index.types.ts";
import type { CauseOfDelivery, IdleStats, LedgerStats, ReleaseMaps, ReleaseStats, TickOffer } from "./journal-and-ledger-readings.types.ts";

/**
 * What a `RELEASED #N (session, reason)` line's reason means for the retro (#4689). Keyed by `ReleaseRequest["why"]` in `claim-stall.types.ts`,
 * whose union `org-retro-release-reasons.test.ts` parses, so a reason added there without a classification here fails.
 * `voiding` is a claim that stopped moving (the holder went quiet, or its session vanished); the rest are releases that are not stalls:
 * a row finishing (`merged`), a row closed under the holder (`closed`), and a holder who declared a native edge or a date (`blocked`, `wait`).
 */
export const RELEASE_REASON_KINDS: Record<string, "voiding" | "released"> = {
  stalled: "voiding", gone: "voiding", merged: "released", closed: "released", blocked: "released", wait: "released",
};

/**
 * The tick journal's lines inside the window, as `{at, message}`. A line that is not in `-o short-iso` shape is dropped, and
 * so is one that falls outside the window.
 * @param text the tick journal's text
 * @param window the window the lines must fall in
 * @param window.since the window's start, in epoch ms
 * @param window.until the window's end, in epoch ms
 */
export function journalLines(text: string, window: TimeWindow): JournalLine[] {
  const lines: JournalLine[] = [];
  for (const line of text.split("\n")) {
    const found = journalLineOf(line, window);
    if (found !== null) lines.push(found);
  }
  return lines;
}

/**
 * One line of the tick journal as `{at, message}`, or `null` when it is not in `-o short-iso` shape or falls outside the window.
 * @param line the journal line
 * @param window the window the line must fall in
 * @param window.since the window's start, in epoch ms
 * @param window.until the window's end, in epoch ms
 */
function journalLineOf(line: string, { since, until }: TimeWindow): JournalLine | null {
  const match = JOURNAL_LINE.exec(line);
  if (match === null) return null;
  const at = Date.parse(match[1]);
  return at >= since && at <= until ? { at, message: match[2] } : null;
}

/**
 * IDLE MINUTES WHILE A CLAIMABLE ROW EXISTED, and what that means precisely: the ticks in which a `ready-row-unclaimed` offer
 * went `UNDELIVERED` or `DEFERRED` (the gate offered a Ready row, and no engineer was idle and allowed to take it; `DEFERRED` is the
 * wait for a seat that is merely busy, which `wake.ts` stopped counting as a fault in a11ign/a11ign#3266 and which is still idle
 * capacity beside claimable work), each counted as `TICK_MINUTES`. INFERRED FROM THE JOURNAL, NOT MEASURED PER SESSION: it says a claimable row waited through a tick, not how
 * many sessions sat idle in it -- so it is a floor on lost time, and the number to read it against is the day before.
 * A TICK STARTED INSIDE A PAUSE (`paused`, from `pausedIntervals`) is not a tick the org could have filled: the Claude allowance held the work, so
 * it is neither counted in `ticks` nor in `idleMinutes`, and its idle offers are counted apart as `pausedIdleMinutes` (excluded, and said so).
 * @param lines the journal's lines in the window
 * @param paused the Claude pauses, whose ticks are not counted
 */
export function idleStats(lines: JournalLine[], paused: PausedInterval[] = []): IdleStats {
  const ticks = tickOffers(lines, paused);
  const open = ticks.filter((tick) => !tick.inPause);
  const idle = open.filter((tick) => tick.offeredIdle).length;
  const pausedIdle = ticks.filter((tick) => tick.inPause && tick.offeredIdle).length;
  return { ticksWithIdleOffer: idle, idleMinutes: idle * TICK_MINUTES, ticks: open.length, pausedIdleMinutes: pausedIdle * TICK_MINUTES };
}

/** Every tick `lines` start, with whether it began inside one of `paused` and whether an idle offer followed it. An offer before the first tick belongs to none. */
function tickOffers(lines: JournalLine[], paused: PausedInterval[]): TickOffer[] {
  let ticks: TickOffer[] = [];
  for (const { at, message } of lines) {
    if (TICK_START.test(message)) ticks.push(tickAt(at, paused));
    else if (IDLE_OFFER.test(message)) ticks = markedLast(ticks);
  }
  return ticks;
}

/**
 * The ticks with the last one marked as offered an idle claimable row; an offer before any tick belongs to none.
 * @param ticks the ticks so far, in order
 */
function markedLast(ticks: TickOffer[]): TickOffer[] {
  const last = ticks.at(-1);
  return last === undefined ? ticks : [...ticks.slice(0, -1), { ...last, offeredIdle: true }];
}

/** A tick that began at `at`, inside a pause when one of `paused` holds that time, with no idle offer yet. */
function tickAt(at: number, paused: PausedInterval[]): TickOffer {
  return { inPause: paused.some(({ from, to }) => at >= from && at < to), offeredIdle: false };
}

/**
 * Claims taken back from their holder, by reason, from the journal's `RELEASED #N (session, reason)` lines. Only the reasons
 * {@link RELEASE_REASON_KINDS} calls `voiding` are `voided` (and listed in `byReason`); every other reason except `merged`, which is a row
 * finishing and is not reported, is counted beside them in `otherReleases` so a declared wait does not move the headline number.
 * An unclassified reason is a voiding: a release nobody has explained is worth a reader's attention.
 * Maps, not plain objects: a journal reason is data, and `constructor` or `__proto__` must count as a reason, not as an inherited property.
 * @param lines the journal's lines in the window, each with its time and message
 */
export function releaseStats(lines: JournalLine[]): ReleaseStats {
  const byReason = new Map<string, number>();
  const otherReleases = new Map<string, number>();
  for (const { message } of lines) {
    const reason = RELEASE.exec(message)?.[3];
    if (reason !== undefined && reason !== "merged") countRelease({ byReason, otherReleases }, reason);
  }
  const voided = byReason.values().reduce((sum, n) => sum + n, 0);
  return { voided, byReason: Object.fromEntries(byReason), otherReleases: Object.fromEntries(otherReleases) };
}

function countRelease({ byReason, otherReleases }: ReleaseMaps, reason: string): void {
  const isKnown = Object.hasOwn(RELEASE_REASON_KINDS, reason);
  const into = !isKnown || RELEASE_REASON_KINDS[reason] === "voiding" ? byReason : otherReleases;
  into.set(reason, (into.get(reason) ?? 0) + 1);
}

/**
 * What the wake ledger says was DELIVERED in the window: `<epochMs>\t<causeKey>[\t...]`, with the three marker lines
 * (`RESET`, `ESCALATED`, `VOIDED`) carrying their key second. THE LEDGER'S FORMAT IS `wake.ts`'s, which this leaf cannot
 * import (`wake` imports the gate), so the shape is read here and `org-retro.test.ts` pins it with a fixture.
 * @param text the wake ledger's text
 * @param window the window the entries must fall in
 * @param window.since the window's start, in epoch ms
 * @param window.until the window's end, in epoch ms
 */
export function ledgerEntries(text: string, window: TimeWindow): LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  for (const line of text.split("\n")) {
    const entry = ledgerEntryOf(line, window);
    if (entry !== null) entries.push(entry);
  }
  return entries;
}

/**
 * One line of the wake ledger as an entry, or `null` when its time is not a number or it falls outside the window.
 * @param line the ledger line
 * @param window the window the entry must fall in
 * @param window.since the window's start, in epoch ms
 * @param window.until the window's end, in epoch ms
 */
function ledgerEntryOf(line: string, { since, until }: TimeWindow): LedgerEntry | null {
  const markers = new Set(["RESET", "ESCALATED", "VOIDED"]);
  const [stamp, first, second = ""] = line.trim().split("\t", 3);
  const at = Number(stamp);
  const isOutsideWindow = !Number.isFinite(at) || first === undefined || at < since || at > until;
  if (isOutsideWindow) return null;
  return markers.has(first) ? { at, key: second, marker: first } : { at, key: first, marker: null };
}

/**
 * Stalls and `org-health` offers, from the ledger: `org-stalled` and `claim-stalled` deliveries, and each `org-health` signal
 * (its causeKey is `ceo/org-health/<signal...>`, so the third segment up to its first `:` names the signal).
 * @param entries the ledger's entries in the window
 */
export function ledgerStats(entries: LedgerEntry[]): LedgerStats {
  const causes = entries.filter((entry) => entry.marker === null).map((entry) => causeOf(entry.key));
  const healthBySignal: Record<string, number> = {};
  for (const { cause, signal } of causes) if (cause === "org-health") healthBySignal[signal] = (healthBySignal[signal] ?? 0) + 1;
  return {
    orgStalled: causes.filter(({ cause }) => cause === "org-stalled").length,
    claimStalled: causes.filter(({ cause }) => cause === "claim-stalled").length,
    healthBySignal,
  };
}

/**
 * The cause a delivery's key names, and the signal of an `org-health` one: the third segment of the key, up to its first `:`.
 * @param key the delivery's cause key
 */
function causeOf(key: string): CauseOfDelivery {
  const [, cause, subject = ""] = key.split("/", 3);
  return { cause, signal: subject.split(":", 1)[0] };
}
