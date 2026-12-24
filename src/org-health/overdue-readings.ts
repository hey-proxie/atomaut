import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { brokenChecks } from "../pulls/red-pr.ts";
import { attempt } from "../lib/attempt.ts";
import { MANUAL_WAIT_HOURS, STALE_WAIT_GRACE_MINUTES, pastGrace } from "../holds/wait-condition.ts";
import { AUTO_OFF_MIRROR_PATH, AUTO_OFF_MIRROR_STALE_MINUTES, AUTO_OFF_RECORD_STALE_MINUTES, AUTO_OFF_REFUSAL_MINUTES, DEFAULT_ROOT, FLEET_IDLE_HOURS, HOURS_FROM_MINUTES, MAX_NAMED, MAX_QUOTED_CHARS, MAX_REASON_CHARS, MINUTES_PER_TICK, MS_PER_HOUR, MS_PER_MINUTE, ORDER_STALL_MINUTES, OVERDUE_PR_MINUTES, OVERDUE_ROW_MINUTES, PANE_PROMPT_MINUTES, PRIMARY_STALE_MINUTES, RED_PR_MINUTES, REFUSED_TICKS, SIGNALS, ageText, clear, hourOf, hoursOf, isoOf, type Reading, type RedPr, type ReviewGatedPr, unknown } from "./thresholds.ts";

/** A review-gated red PR open this long with no reviewer ordered at its head is unasked. */
export const REVIEW_GATED_MINUTES = 120;

/**
 * When a pull request's breakage began, or `null` when it has none to date. Red is decided once, by `red-pr.ts`, and asked here and not re-answered; the hold's own two checks are left out, so every other red is dated by its own check.
 * @param pr the pull request, with its labels and check rollup
 * @param pr.labels its labels
 * @param pr.statusCheckRollup its checks
 * @param options the options `red-pr.ts` takes
 * @param options.holdStands whether the hold still excuses the red; a hold whose reason is gone dates the red it caused
 * @returns epoch ms of the earliest broken check, `null` for none or for a broken check GitHub gave no time
 */
export function redSinceOf(pr: { labels?: any[]; statusCheckRollup?: any[]; }, options?: { holdStands?: (pr: any) => boolean; }): number | null {
  const times = brokenChecks(pr, options).map((check) => check.failedAt).filter(Number.isFinite);
  return times.length > 0 ? Math.min(...times) : null;
}

/**
 * A red PR nobody is on. `failingChecksOrder` woke the owner on the first red, and nothing else asks whether that produced a fix.
 * @param given the time and the red pull requests read for this signal
 * @param given.now the current time, epoch ms
 * @param given.redPrs the red pull requests, or `null` when they could not be read
 */
export function redPrReading({ now, redPrs }: { now: number; redPrs: RedPr[] | null; }): Reading {
  if (redPrs === null) return unknown(SIGNALS.RED_PR, "the open pull requests could not be read");
  const tripped = redPrs.filter((pr) => isUnattended(pr, now)).sort((a, b) => (a.redSince as number) - (b.redSince as number));
  if (tripped.length === 0) {
    const undated = redPrs.filter((pr) => pr.redSince === null);
    return undated.length === 0 ? clear(SIGNALS.RED_PR)
      : unknown(SIGNALS.RED_PR, `${undated.length} red PR(s) carried no check time, so how long they have been red is not known`);
  }
  return redPrTrip(tripped, now);
}

function redPrTrip(tripped: RedPr[], now: number): Reading {
  const first = (tripped[0].redSince as number) + RED_PR_MINUTES * MS_PER_MINUTE;
  const named = tripped.slice(0, MAX_NAMED).map((pr) => `#${pr.number} (red ${ageText((pr.redSince as number), now)}, `
    + `${pr.owner === null ? "NO OWNER" : `owner ${pr.owner}`})`);
  const more = tripped.length > MAX_NAMED ? `, and ${tripped.length - MAX_NAMED} more` : "";
  return { signal: SIGNALS.RED_PR, status: "tripped", firstTrippedAt: first, discriminator: `${SIGNALS.RED_PR}@${hourOf(first)}`,
    detail: `${tripped.length} PR(s) red over ${RED_PR_MINUTES} min with no comment from their owner since: ${named.join("; ")}${more}` };
}

/**
 * No push is assumed: the head is the one that went red, and a push makes a new head with a new run, so a PR still red on its head has had none. A PR with no owner is always unattended, since no account is its owner's to comment as.
 * @param pr the red pull request
 * @param now the current time, epoch ms
 */
function isUnattended(pr: RedPr, now: number) {
  if (pr.redSince === null || now - pr.redSince < RED_PR_MINUTES * MS_PER_MINUTE) return false;
  if (pr.owner === null) return true;
  const since = pr.redSince;
  return !pr.ownerCommentAts.some((at) => at >= since);
}

/**
 * A check that names a review as its remedy is answered by a reviewer, not by its author, so a red with no reviewer ordered at its head is the gate sitting on its own answer.
 * @param given the time and the review-gated pull requests read for this signal
 * @param given.now the current time, epoch ms
 * @param given.prs the review-gated pull requests, or `null` when they could not be read
 */
export function reviewGatedUnaskedReading({ now, prs }: { now: number; prs: ReviewGatedPr[] | null; }): Reading {
  if (prs === null) return unknown(SIGNALS.REVIEW_GATED_UNASKED, "the open pull requests could not be read");
  const unasked = prs.filter((pr) => !pr.reviewerOrdered);
  const tripped = unasked.filter((pr) => pr.redSince !== null && now - pr.redSince >= REVIEW_GATED_MINUTES * MS_PER_MINUTE)
    .sort((a, b) => (a.redSince as number) - (b.redSince as number));
  if (tripped.length === 0) {
    const undated = unasked.filter((pr) => pr.redSince === null);
    return undated.length === 0 ? clear(SIGNALS.REVIEW_GATED_UNASKED)
      : unknown(SIGNALS.REVIEW_GATED_UNASKED, `${undated.length} review-gated red PR(s) carried no check time, so how long they have been red is not known`);
  }
  return reviewGatedTrip(tripped, now);
}

function reviewGatedTrip(tripped: ReviewGatedPr[], now: number): Reading {
  const first = (tripped[0].redSince as number) + REVIEW_GATED_MINUTES * MS_PER_MINUTE;
  const named = tripped.slice(0, MAX_NAMED).map((pr) => `#${pr.number} (red ${ageText(pr.redSince as number, now)}, no reviewer ordered at its head)`);
  const more = tripped.length > MAX_NAMED ? `, and ${tripped.length - MAX_NAMED} more` : "";
  return { signal: SIGNALS.REVIEW_GATED_UNASKED, status: "tripped", firstTrippedAt: first, discriminator: `${SIGNALS.REVIEW_GATED_UNASKED}@${hourOf(first)}`,
    detail: `${tripped.length} PR(s) red over ${REVIEW_GATED_MINUTES} min whose failing checks name a review as the remedy, with no reviewer ordered: ${named.join("; ")}${more}` };
}

/**
 * The counter is read, not recounted. It is keyed on the row refs, not an hour, because the counter carries ticks and no time: an hour derived from now minus the ticks drifts by a tick's jitter and would re-ask across an hour boundary.
 * @param given the claim-refusal counter, read for this signal
 * @param given.refusals the refused rows by ref, or `null` when the counter was not read
 */
export function refusedRowReading({ refusals }: { refusals: Record<string, { reason: string; ticks: number; }> | null; }): Reading {
  if (refusals === null) return unknown(SIGNALS.REFUSED_ROW, "the claim-refusal counter was not read");
  const over = Object.entries(refusals).filter(([, seen]) => seen.ticks >= REFUSED_TICKS).sort(([a], [b]) => a.localeCompare(b));
  if (over.length === 0) return clear(SIGNALS.REFUSED_ROW);
  const named = over.slice(0, MAX_NAMED).map(([ref, seen]) => `${ref} (${seen.ticks} ticks, about ${hoursOf(seen.ticks * MINUTES_PER_TICK)} h): `
    + `${seen.reason.replace(/\s+/g, " ").slice(0, MAX_QUOTED_CHARS)}`);
  const more = over.length > MAX_NAMED ? `, and ${over.length - MAX_NAMED} more` : "";
  return { signal: SIGNALS.REFUSED_ROW, status: "tripped", firstTrippedAt: null,
    discriminator: `${SIGNALS.REFUSED_ROW}@${over.map(([ref]) => ref).join(",")}`,
    detail: `${over.length} Ready row(s) refused over ${REFUSED_TICKS} ticks: ${named.join("; ")}${more}` };
}

/**
 * `primary-stale` already tells `ceo` on the tick it appears, so this adds the age, which says whether that telling produced a fix.
 * @param given the primary checkout's drift and when it was first seen
 * @param given.now the current time, epoch ms
 * @param given.drift commits behind and ahead of `origin/main` and the dirty tracked paths, or `null` when the primary could not be asked
 * @param given.since when the drift was first seen, epoch ms, or `null` when nothing dates it
 */
export function primaryReading({ now, drift, since }: { now: number; drift: { behind: number; ahead: number; dirty: string[]; } | null; since: number | null; }): Reading {
  if (drift === null) return unknown(SIGNALS.PRIMARY, "the primary checkout could not be asked (a linked worktree, CI, or git refused)");
  if (drift.behind === 0 && drift.ahead === 0 && drift.dirty.length === 0) return clear(SIGNALS.PRIMARY);
  if (since === null) return unknown(SIGNALS.PRIMARY, "the primary is off origin/main but nothing dated how long");
  const tripAt = since + PRIMARY_STALE_MINUTES * MS_PER_MINUTE;
  if (now < tripAt) return clear(SIGNALS.PRIMARY);
  return { signal: SIGNALS.PRIMARY, status: "tripped", firstTrippedAt: tripAt, discriminator: `${SIGNALS.PRIMARY}@${hourOf(tripAt)}`,
    detail: `the primary has been off origin/main for ${ageText(since, now)} (since ${isoOf(since)}): ${drift.behind} commit(s) behind, `
      + `${drift.ahead} ahead, ${drift.dirty.length} dirty tracked path(s)` };
}

/**
 * What the fleet did in the last `FLEET_IDLE_HOURS`: how many captures, and when the last one finished (`null` when none is known).
 */
export type FleetCaptures = { captures24h: number, lastCaptureAt: number | null };
/**
 * What is waiting for the fleet: open `fleet-gated` rows nothing else stops, and lab jobs queued for it.
 */
export type FleetWaiting = { rows: (number | string)[], labJobs: string[] };

/**
 * An idle fleet nobody needs is healthy, so idleness alone is never a trip, and a fleet that could not be asked is never idle. A zero count beside a last capture inside the window contradicts itself, so it is stated as unknown.
 * @param given the fleet's captures and what waits for it, read for this signal
 * @param given.now the current time, epoch ms
 * @param given.fleet the captures, or `null` when they could not be read
 * @param given.waiting what waits for the fleet, or `null` when it was not read
 */
export function fleetIdleReading({ now, fleet, waiting }: { now: number; fleet: FleetCaptures | null; waiting: FleetWaiting | null; }): Reading {
  if (fleet === null) return unknown(SIGNALS.FLEET_IDLE, "the fleet's captures could not be read, so it is not known to be idle");
  if (fleet.captures24h > 0) return clear(SIGNALS.FLEET_IDLE);
  const windowMs = FLEET_IDLE_HOURS * MS_PER_HOUR;
  if (fleet.lastCaptureAt !== null && now - fleet.lastCaptureAt < windowMs) {
    return unknown(SIGNALS.FLEET_IDLE, "the fleet reports zero captures in the window and a last capture inside it");
  }
  if (waiting === null) return unknown(SIGNALS.FLEET_IDLE, "the fleet has captured nothing for over the threshold, but what waits for it was not read");
  const waits = waiting.rows.length + waiting.labJobs.length;
  if (waits === 0) return clear(SIGNALS.FLEET_IDLE);
  return fleetIdleTrip({ now, fleet, waiting, waits, windowMs });
}

function fleetIdleTrip({ now, fleet, waiting, waits, windowMs }: { now: number; fleet: FleetCaptures; waiting: FleetWaiting; waits: number; windowMs: number; }): Reading {
  const last = fleet.lastCaptureAt;
  const first = last === null ? null : last + windowMs;
  const named = [...waiting.rows.slice(0, MAX_NAMED).map((row) => `#${row}`), ...waiting.labJobs.slice(0, MAX_NAMED)].join(", ");
  const key = last === null ? [...waiting.rows, ...waiting.labJobs].sort().join(",") : hourOf((first as number));
  return { signal: SIGNALS.FLEET_IDLE, status: "tripped", firstTrippedAt: first, discriminator: `${SIGNALS.FLEET_IDLE}@${key}`,
    detail: `${fleet.captures24h} captures in the last ${FLEET_IDLE_HOURS} h; the last was `
      + `${last === null ? "never recorded" : `${isoOf(last)} (${ageText(last, now)} ago)`}; ${waits} thing(s) wait for the fleet: ${named}` };
}

/**
 * One open item the outcome clock runs on. `since` is when it OPENED (epoch ms): a PR's `createdAt`, a row's newest claim record. It is `null` when nothing dates it, which is an unknown and never an age. `reason` is the gate's own label for the state (`stallReasonOf` for a PR) and is DISPLAYED, never a condition; `owner` is `null` when NOBODY could be named. `boundMinutes` is the item's OWN bound, set by the reader that measured one (an idle claimed row's 80 minutes, #3569) and absent for every other item, which keeps its kind's.
 */
export type OverdueCandidate = { kind: "pr" | "row", number: number | string, reason: string, owner: string | null, since: number | null, boundMinutes?: number };
/**
 * @param minutes how long the item has been open, in minutes
 * @returns how long an item has been open: minutes under two hours, hours to one decimal after
 */
export const openFor = (minutes: number): string => (minutes >= HOURS_FROM_MINUTES ? `${hoursOf(minutes)} h` : `${minutes} min`);

/**
 * @param item the candidate whose bound is wanted
 * @returns the minutes it may stay open before it is overdue: its own when it carries one, else its kind's
 */
const boundOf = (item: OverdueCandidate): number => item.boundMinutes ?? (item.kind === "pr" ? OVERDUE_PR_MINUTES : OVERDUE_ROW_MINUTES);

/**
 * Only a merge or a close stops the clock, and no state exempts an item, because a gate's understanding of the state is never a condition for raising it. An item with no opening time, or an unread list, makes the answer unknown unless another item trips.
 * @param given the open items and the reads that were refused, for this signal
 * @param given.now the current time, epoch ms
 * @param given.items the open pull requests and claimed rows, or `null` for a refused pull request read
 * @param given.unread the names of the reads that were refused, such as the rows
 */
export function overdueReading({ now, items, unread = [] }: { now: number; items: OverdueCandidate[] | null; unread?: string[]; }): Reading {
  if (items === null) return unknown(SIGNALS.OVERDUE, "the open pull requests could not be read");
  const crossedAt = (item: OverdueCandidate) => (item.since as number) + boundOf(item) * MS_PER_MINUTE;
  const overdue = items.filter((item) => item.since !== null && now >= crossedAt(item)).sort((a, b) => crossedAt(a) - crossedAt(b));
  if (overdue.length === 0) return noneOverdueReading(items, unread);
  const named = overdueNamed(overdue, now);
  const more = overdue.length > MAX_NAMED ? `, and ${overdue.length - MAX_NAMED} more` : "";
  const key = overdue.map((item) => `${item.kind}#${item.number}:${item.reason}`).sort().join(",");
  return { signal: SIGNALS.OVERDUE, status: "tripped", firstTrippedAt: crossedAt(overdue[0]), discriminator: `${SIGNALS.OVERDUE}@${key}`,
    detail: `${overdue.length} open item(s) not merged or closed within ${OVERDUE_PR_MINUTES} min (a PR) or ${OVERDUE_ROW_MINUTES} min (a claimed row): ${named.join("; ")}${more}` };
}

function overdueNamed(overdue: OverdueCandidate[], now: number): string[] {
  return overdue.slice(0, MAX_NAMED).map((item) => `#${item.number} (${item.kind === "pr" ? "PR" : "row"}, ${item.reason}, open `
    + `${openFor(Math.round((now - (item.since as number)) / MS_PER_MINUTE))}, ${item.owner === null ? "NO OWNER" : `owner ${item.owner}`}`
    + `${item.boundMinutes === undefined ? "" : `, bound ${item.boundMinutes} min`})`);
}

function noneOverdueReading(items: OverdueCandidate[], unread: string[]): Reading {
  const undated = items.filter((item) => item.since === null).length;
  const doubts = [...(undated > 0 ? [`${undated} open item(s) carried no opening time, so how long they have been open is not known`] : []),
    ...unread.map((what) => `${what} could not be read, so how long those items have been open is not known`)];
  return doubts.length === 0 ? clear(SIGNALS.OVERDUE) : unknown(SIGNALS.OVERDUE, doubts.join("; "));
}

/**
 * The gate orders the setter once the named condition holds, and this asks whether that produced a removal after the grace.
 * @param given the waits whose condition is true, read for this signal
 * @param given.now the current time, epoch ms
 * @param given.stale the waits whose condition is true, with when it became true, or `null` for a refused read of the rows and pull requests
 */
export function staleWaitReading({ now, stale }: {
        now: number; stale: {
            item: { kind: string; number: number; repoKey?: string; }; wait: { text: string; key: string; }; setter: string;
            resolvedAt: number | null;
        }[] | null;
    }): Reading {
  if (stale === null) return unknown(SIGNALS.STALE_WAIT, "the rows and pull requests carrying waits could not be read");
  const over = stale.filter((s) => s.resolvedAt !== null && pastGrace(s.resolvedAt, now))
    .sort((a, b) => (a.resolvedAt as number) - (b.resolvedAt as number));
  if (over.length === 0) return staleWaitNone(stale);
  return staleWaitTrip(over, now);
}

function staleWaitNone(stale: { resolvedAt: number | null }[]): Reading {
  const undated = stale.filter((s) => s.resolvedAt === null);
  return undated.length === 0 ? clear(SIGNALS.STALE_WAIT)
    : unknown(SIGNALS.STALE_WAIT, `${undated.length} wait(s) have a true condition that nothing dated, so how long they have stood is not known`);
}

function staleWaitTrip(over: { item: { kind: string; number: number; repoKey?: string; }; wait: { text: string; key: string; }; setter: string; resolvedAt: number | null; }[], now: number): Reading {
  const first = (over[0].resolvedAt as number) + STALE_WAIT_GRACE_MINUTES * MS_PER_MINUTE;
  const named = over.slice(0, MAX_NAMED).map((s) => `${s.item.repoKey ?? ""}#${s.item.number} (\`Waiting-for: ${s.wait.text}\` true for `
    + `${ageText((s.resolvedAt as number), now)}, setter ${s.setter})`);
  const more = over.length > MAX_NAMED ? `, and ${over.length - MAX_NAMED} more` : "";
  const key = over.map((s) => `${s.item.repoKey ?? ""}#${s.item.number}:${s.wait.key}`).sort().join(",");
  return { signal: SIGNALS.STALE_WAIT, status: "tripped", firstTrippedAt: first, discriminator: `${SIGNALS.STALE_WAIT}@${key}`,
    detail: `${over.length} wait(s) still stand over ${STALE_WAIT_GRACE_MINUTES} min after the condition they name became true: ${named.join("; ")}${more}` };
}

/**
 * `hold:*`, `answer:*` and the blocked label do not clear themselves, so with no readable `Waiting-for:` nothing can say they are over. The age is time since the item's last activity, not its opening, since an item somebody is working on is not stalled.
 * @param given the waits that name no reason, read for this signal
 * @param given.now the current time, epoch ms
 * @param given.bare the waits that name no readable condition, with their last activity, or `null` for a refused read
 * @param given.manual how many waits are `manual`, which are allowed and only counted
 */
export function waitWithoutReasonReading({ now, bare, manual = 0 }: { now: number; bare: { item: { kind: string; number: number; repoKey?: string; }; fields: string[]; quietSince: number | null; atOnce?: boolean; }[] | null; manual?: number; }): Reading {
  if (bare === null) return unknown(SIGNALS.WAIT_WITHOUT_REASON, "the rows and pull requests carrying waits could not be read");
  const quiet = bare.flatMap((wait) => {
    const trippedAt = bareTrippedAt(wait, now);
    return trippedAt === null ? [] : [{ ...wait, trippedAt }];
  }).sort((a, b) => a.trippedAt - b.trippedAt);
  if (quiet.length === 0) return waitWithoutReasonNone(bare);
  return waitWithoutReasonTrip(quiet, manual, now);
}

function waitWithoutReasonNone(bare: { quietSince: number | null }[]): Reading {
  const undated = bare.filter((b) => b.quietSince === null);
  return undated.length === 0 ? clear(SIGNALS.WAIT_WITHOUT_REASON)
    : unknown(SIGNALS.WAIT_WITHOUT_REASON, `${undated.length} wait(s) with no reason carried no activity time, so how long they have stood is not known`);
}

function waitWithoutReasonTrip(quiet: { item: { kind: string; number: number; repoKey?: string; }; fields: string[]; quietSince: number | null; atOnce?: boolean; trippedAt: number; }[], manual: number, now: number): Reading {
  const named = quiet.slice(0, MAX_NAMED).map((b) => `${b.item.repoKey ?? ""}#${b.item.number} (${b.fields.join(", ")}, ${b.atOnce ? "no reason given" : "quiet "
    + ageText((b.quietSince as number), now)})`);
  const more = quiet.length > MAX_NAMED ? `, and ${quiet.length - MAX_NAMED} more` : "";
  const key = quiet.map((b) => `${b.item.repoKey ?? ""}#${b.item.number}`).sort().join(",");
  return { signal: SIGNALS.WAIT_WITHOUT_REASON, status: "tripped", firstTrippedAt: quiet[0].trippedAt, discriminator: `${SIGNALS.WAIT_WITHOUT_REASON}@${key}`,
    detail: `${quiet.length} wait(s) name no readable condition and are either parked with no reason or have been quiet over ${MANUAL_WAIT_HOURS} h: ${named.join("; ")}${more}; `
      + `${manual} further wait(s) are \`manual\`, which is allowed and counted` };
}

/**
 * A parked row with no reason is the defect itself, so it is nameable at once rather than after the quiet hours a hold earns. Every other bare wait is nameable `MANUAL_WAIT_HOURS` after the item's last activity.
 * @param given the bare wait's quiet time and whether it is nameable at once
 * @param given.quietSince when the item last had activity, epoch ms, or `null` when nothing dated it
 * @param given.atOnce whether the wait is nameable at once
 * @param now the current time, epoch ms
 * @returns when the bare wait became nameable, or `null` while it is not
 */
function bareTrippedAt({ quietSince, atOnce }: { quietSince: number | null; atOnce?: boolean; }, now: number): number | null {
  if (atOnce === true) return quietSince ?? now;
  return quietSince !== null && now - quietSince >= MANUAL_WAIT_HOURS * MS_PER_HOUR ? quietSince + MANUAL_WAIT_HOURS * MS_PER_HOUR : null;
}

/**
 * One order that has not reached a seat: `deferred` is a derived order the waker refused because its seat is mid-turn, named by its causeKey and dated by the tick that FIRST deferred it; `queue` is a standing seat's inbox, named by the seat and dated by its OLDEST authored order. `since` is epoch ms.
 */
export type StalledOrder = { kind: "deferred" | "queue", name: string, since: number };

/**
 * A deferral is not a fault, but one that outlasts the bound is a stall nobody was told of. It is strictly over the bound, as `refusalReport`'s `isOverdue` is, so the signal and the `UNDELIVERED` line agree on the minute.
 * @param given the stalled orders and queues, read for this signal
 * @param given.now the current time, epoch ms
 * @param given.stalled the deferred orders and queued orders, or `null` when the waker's record could not be read
 */
export function orderStallReading({ now, stalled }: { now: number; stalled: StalledOrder[] | null; }): Reading {
  if (stalled === null) return unknown(SIGNALS.ORDER_STALLED, "the waker's record of deferred orders and queued orders could not be read");
  const over = stalled.filter((s) => now - s.since > ORDER_STALL_MINUTES * MS_PER_MINUTE).sort((a, b) => a.since - b.since || a.name.localeCompare(b.name));
  if (over.length === 0) return clear(SIGNALS.ORDER_STALLED);
  const named = over.slice(0, MAX_NAMED).map((s) => `${s.kind === "queue" ? `the queue of ${s.name}` : s.name} (${ageText(s.since, now)})`);
  const more = over.length > MAX_NAMED ? `, and ${over.length - MAX_NAMED} more` : "";
  const key = over.map((s) => `${s.kind}:${s.name}`).sort().join(",");
  return { signal: SIGNALS.ORDER_STALLED, status: "tripped", firstTrippedAt: over[0].since + ORDER_STALL_MINUTES * MS_PER_MINUTE,
    discriminator: `${SIGNALS.ORDER_STALLED}@${key}`,
    detail: `${over.length} order(s) or queue(s) have waited over ${ORDER_STALL_MINUTES} min on a session that is busy: ${named.join("; ")}${more}` };
}

/**
 * One pane whose visible screen is an interactive prompt: the session it belongs to, herdr's pane id, WHICH prompt it is, and the tick that FIRST saw it (`since`, epoch ms -- herdr stamps no time on a screen, so the waker keeps the first sighting).
 */
export type PromptPane = { session: string, pane: string, prompt: string, since: number };

/**
 * Codex's working-directory picker and trust prompts wait for a human at a terminal nobody reads, and the pane reports no failure, so the session never started.
 * @param given the panes read for this signal
 * @param given.now the current time, epoch ms
 * @param given.panes the panes at an interactive prompt, or `null` when herdr's panes could not be read
 */
export function panePromptReading({ now, panes }: { now: number; panes: PromptPane[] | null; }): Reading {
  if (panes === null) return unknown(SIGNALS.PANE_AT_PROMPT, "herdr's panes could not be read");
  const over = panes.filter((p) => now - p.since > PANE_PROMPT_MINUTES * MS_PER_MINUTE).sort((a, b) => a.since - b.since || a.session.localeCompare(b.session));
  if (over.length === 0) return clear(SIGNALS.PANE_AT_PROMPT);
  const named = over.slice(0, MAX_NAMED).map((p) => `${p.session} (pane ${p.pane}, ${p.prompt}, ${ageText(p.since, now)})`);
  const more = over.length > MAX_NAMED ? `, and ${over.length - MAX_NAMED} more` : "";
  const key = over.map((p) => `${p.session}:${p.pane}`).sort().join(",");
  return { signal: SIGNALS.PANE_AT_PROMPT, status: "tripped", firstTrippedAt: over[0].since + PANE_PROMPT_MINUTES * MS_PER_MINUTE,
    discriminator: `${SIGNALS.PANE_AT_PROMPT}@${key}`,
    detail: `${over.length} pane(s) have stood at an interactive prompt for over ${PANE_PROMPT_MINUTES} min: ${named.join("; ")}${more}` };
}

/**
 * The refusal `fleet-auto-off.mjs` keeps in its state file. `at` is the LAST tick that refused (rewritten every ten seconds) and `since` is the FIRST tick of the unbroken run, `null` when the record carries none: a tick that proceeds, or has nothing to power off, writes `refusal: null`, which is what ends a run.
 */
export type AutoOffRefusal = { reason: string, detail: string, at: number, since: number | null };
/**
 * What the mirror said, or WHY it could not be read. `readAt` is when `fleet-watch` read the record off the control plane (epoch ms), NOT when this tick ran. `refusal: null` is a mirror that was read and records no refusal, which is not the same as `unreadable`.
 */
export type AutoOffFact = { unreadable: string } | { refusal: AutoOffRefusal | null, readAt: number };

/**
 * The age is taken from `since`, not `at`, because `at` is the latest tick and is seconds old for as long as a refusal stands. A mirror that cannot be read, or that was read longer ago than its stale limit, is an unknown and never a clear, since a watcher that did not look proves nothing.
 * @param given the refusal fact read for this signal
 * @param given.now the current time, epoch ms
 * @param given.autoOff what the mirror said, or why it could not be read
 */
export function autoOffRefusalReading({ now, autoOff }: { now: number; autoOff: AutoOffFact; }): Reading {
  const signal = SIGNALS.AUTO_OFF_REFUSING;
  if ("unreadable" in autoOff) return unknown(signal, autoOff.unreadable);
  const { refusal, readAt } = autoOff;
  if (now - readAt > AUTO_OFF_MIRROR_STALE_MINUTES * MS_PER_MINUTE) {
    return unknown(signal, `the auto-off mirror was last read off the control plane ${ageText(readAt, now)} ago (limit ${AUTO_OFF_MIRROR_STALE_MINUTES} min), so whether fleet auto-off is refusing is not known`);
  }
  if (refusal === null) return clear(signal);
  return autoOffRecordReading({ now, refusal, readAt });
}

function autoOffRecordReading({ now, refusal, readAt }: { now: number; refusal: AutoOffRefusal; readAt: number }): Reading {
  const signal = SIGNALS.AUTO_OFF_REFUSING;
  if (readAt - refusal.at > AUTO_OFF_RECORD_STALE_MINUTES * MS_PER_MINUTE) {
    return unknown(signal, `the record's last refusal (${refusal.reason}) was written ${ageText(refusal.at, readAt)} before the mirror read it, so the timer had stopped and whether it still refuses is not known`);
  }
  if (refusal.since === null) return unknown(signal, `the record names a refusal (${refusal.reason}) but carries no \`since\`, so how long it has stood is not known`);
  if (refusal.since > refusal.at) return unknown(signal, `the record's refusal began (${isoOf(refusal.since)}) after its last tick (${isoOf(refusal.at)}), so its age is not known`);
  const tripAt = refusal.since + AUTO_OFF_REFUSAL_MINUTES * MS_PER_MINUTE;
  if (now <= tripAt) return clear(signal);
  return { signal, status: "tripped", firstTrippedAt: tripAt, discriminator: `${signal}@${isoOf(refusal.since)}`,
    detail: `fleet auto-off has refused to power workers off for ${ageText(refusal.since, now)} (\`${refusal.reason}\`): ${refusal.detail.slice(0, MAX_QUOTED_CHARS)}` };
}

const isObject = (value: unknown): value is Record<string, any> => value !== null && typeof value === "object" && !Array.isArray(value);
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/**
 * The fleet's refusal record, as `fleet-watch` mirrored it (`AUTO_OFF_MIRROR_PATH`) from the control plane. Never throws and never ssh: the file is read off this checkout like any other. A checkout `fleet-watch` does not run in holds no mirror, and that absence is the answer.
 * @param given the mirror's location and the reader for it
 * @param given.root the checkout the mirror is read from
 * @param given.read reads the mirror file's text, throwing when it cannot
 */
export function readAutoOffRefusal({ root = DEFAULT_ROOT, read = (path) => readFileSync(path, "utf8") }: { root?: string; read?: (path: string) => string; } = {}): AutoOffFact {
  const path = resolve(root, AUTO_OFF_MIRROR_PATH);
  return parseAutoOffMirror(readOrNull(read, path), path);
}

/**
 * The refusal record, from the mirror file as text: `{ readAt, record }`, `record` being the control plane's state file verbatim (`{}` when it has none). Absent and malformed are not the same as refused nothing, so anything this reading cannot believe is unreadable, never a `null` refusal.
 * @param text the mirror file's text, or `null` for a file that could not be read
 * @param path the file's path, used only in the message
 */
export function parseAutoOffMirror(text: string | null, path: string): AutoOffFact {
  if (text === null) return { unreadable: `\`${path}\` could not be read, so whether fleet auto-off is refusing is not known` };
  const parsed = attempt(() => JSON.parse(text));
  if (!parsed.ok) return { unreadable: `\`${path}\` is not JSON (${String((parsed.error as any)?.message ?? parsed.error).split("\n")[0].slice(0, MAX_REASON_CHARS)})` };
  return autoOffFactOf(parsed.value, path);
}

function autoOffFactOf(mirror: unknown, path: string): AutoOffFact {
  if (!isObject(mirror) || !isTime(mirror.readAt) || !isObject(mirror.record)) return { unreadable: `\`${path}\` is not \`{ readAt, record }\`` };
  const refusal = mirror.record.refusal ?? null;
  if (refusal === null) return { refusal: null, readAt: mirror.readAt };
  const isMalformedRefusal = typeof refusal.reason !== "string" || typeof refusal.detail !== "string" || !isTime(refusal.at) || !(refusal.since === undefined || isTime(refusal.since));
  if (isMalformedRefusal) {
    return { unreadable: `\`${path}\` holds a refusal without a reason, a detail and a time` };
  }
  return { refusal: { reason: refusal.reason, detail: refusal.detail, at: refusal.at, since: refusal.since ?? null }, readAt: mirror.readAt };
}

/**
 * Refusals each answer one claim, so their sum is nobody's reading unless something counts them. Ten refusals in the window is a storm, so eleven trip.
 */
export const CLAIM_REFUSAL_STORM_REFUSALS = 10;
/** The window those refusals are counted in. */
export const CLAIM_REFUSAL_STORM_MINUTES = 15;

/**
 * @param read reads the file's text
 * @param path the file to read
 * @returns the text, or `null` for a file that cannot be read: absent is not empty
 */
export function readOrNull(read: (path: string) => string, path: string): string | null {
  try {
    return read(path);
  } catch {
    return null;
  }
}
