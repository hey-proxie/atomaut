/** The tick journal's and the wake ledger's lines, read into the idle, release, stall and ledger figures of the org retro. Nothing here reads a file. */
import { IDLE_OFFER, JOURNAL_LINE, RELEASE, TICK_MINUTES, TICK_START, type PausedInterval } from "./retro-window-and-journal-patterns.ts";

/**
 * What a `RELEASED #N (session, reason)` line's reason means for the retro (#4689). Keyed by `ReleaseRequest["why"]` in `claim-stall.ts`,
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
 * @param lines the journal's lines in the window
 * @param paused the Claude pauses, whose ticks are not counted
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
 * Claims taken back from their holder, by reason, from the journal's `RELEASED #N (session, reason)` lines. Only the reasons
 * {@link RELEASE_REASON_KINDS} calls `voiding` are `voided` (and listed in `byReason`); every other reason except `merged`, which is a row
 * finishing and is not reported, is counted beside them in `otherReleases` so a declared wait does not move the headline number.
 * An unclassified reason is a voiding: a release nobody has explained is worth a reader's attention.
 * Maps, not plain objects: a journal reason is data, and `constructor` or `__proto__` must count as a reason, not as an inherited property.
 * @param lines the journal's lines in the window, each with its time and message
 */
export function releaseStats(lines: { at: number; message: string; }[]): { voided: number; byReason: Record<string, number>; otherReleases: Record<string, number>; } {
  const byReason = new Map<string, number>();
  const otherReleases = new Map<string, number>();
  for (const { message } of lines) {
    const reason = RELEASE.exec(message)?.[3];
    if (reason !== undefined && reason !== "merged") countRelease({ byReason, otherReleases }, reason);
  }
  const voided = [...byReason.values()].reduce((sum, n) => sum + n, 0);
  return { voided, byReason: Object.fromEntries(byReason), otherReleases: Object.fromEntries(otherReleases) };
}

function countRelease({ byReason, otherReleases }: { byReason: Map<string, number>; otherReleases: Map<string, number>; }, reason: string): void {
  const known = Object.hasOwn(RELEASE_REASON_KINDS, reason);
  const into = !known || RELEASE_REASON_KINDS[reason] === "voiding" ? byReason : otherReleases;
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
 * @param entries the ledger's entries in the window
 */
export function ledgerStats(entries: { at: number; key: string; marker: string | null; }[]): { orgStalled: number; claimStalled: number; healthBySignal: Record<string, number>; } {
  let orgStalled = 0;
  let claimStalled = 0;
  const healthBySignal: Record<string, number> = {};
  for (const { key } of entries.filter((entry) => entry.marker === null)) {
    const [, cause, subject = ""] = key.split("/");
    if (cause === "org-stalled") orgStalled += 1;
    else if (cause === "claim-stalled") claimStalled += 1;
    else if (cause === "org-health") healthBySignal[subject.split(":")[0]] = (healthBySignal[subject.split(":")[0]] ?? 0) + 1;
  }
  return { orgStalled, claimStalled, healthBySignal };
}
