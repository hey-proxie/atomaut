/**
 * This module is pure and deterministic: it asks no provider and reads nothing.
 */
import { claudeTurns } from "../accounts/token-audit.ts";

/** It counts the distinct pull request heads the worker was told were red, so a reminder of the same red is not a second failure. The count comes from the claim-orders record's deliveries. */
export const ESCALATE_CI_FAILURES = 2;
/** It escalates at 10, one before the report's stop trips above 10, so the decision lands first. The test pins it equal to the report's `MAX_COMPACTIONS`, which this pure module cannot import. */
export const ESCALATE_COMPACTIONS = 10;
/** The author chose it: 2.3 times the Haiku trial's peak and under every worker's p90, and not yet tuned from the decision log's `escalate` lines. */
export const ESCALATE_TURNS = 300;

/** What the gate calls a settled red on a pull request: the cause {@link claimFacts} counts, spelled out for the reason `claim-stall.ts`'s `CLAIM_STALLED` gives. */
export const CI_FAILING_CAUSE = "pr-checks-failing";
/** The kind of the line this module adds to the claim-orders record: what makes the escalation once per row, and survives a restart that died half way. */
export const ESCALATION_KIND = "escalation";
/** The decision log's `use` for an escalation, with `via: none`. */
export const ESCALATION_USE = "model-escalation";

export type Caps = { ciFailures: number; turns: number; compactions: number };
export const DEFAULT_CAPS: Caps = Object.freeze({ ciFailures: ESCALATE_CI_FAILURES, turns: ESCALATE_TURNS, compactions: ESCALATE_COMPACTIONS });

/** `model` is the id the worker was started with, or `null` when the record does not say; the three counts are `null` when they could not be read. */
export type Facts = { model: string | null; ciFailures: number | null; turns: number | null; compactions: number | null; escalated?: boolean };
export type Verdict = { action: "stay"; why: string } | { action: "escalate"; reason: string };

export const isHaiku = (model: string | null): boolean => model !== null && /haiku/i.test(model);

/**
 * STAY OR ESCALATE, PURE. A Haiku worker that has not been escalated before and has reached a cap escalates, with the reason in words; everything else stays, with the reason it stays.
 * A model that is not Haiku -- or not known -- never escalates, and neither does a row that already has.
 * A null count never escalates, and a worker whose model is not in the record stays, since it is not known to be Haiku.
 * @param facts the row's model and counts
 * @param caps the limits each count is compared with
 */
export function shouldEscalate(facts: Facts, caps: Caps = DEFAULT_CAPS): Verdict {
  if (facts.escalated === true) return { action: "stay", why: "this row was already escalated once" };
  if (!isHaiku(facts.model)) return { action: "stay", why: facts.model === null ? "the worker's model is not in the record" : `the worker is on ${facts.model}, not Haiku` };
  const reason = capReached(facts, caps);
  return reason === null ? { action: "stay", why: "no cap is reached" } : { action: "escalate", reason };
}

/**
 * The first cap a count has reached, in the order a reader would want them: a red pull request, then thrash, then length.
 * @param facts the row's counts
 * @param caps the limits each count is compared with
 */
function capReached(facts: Facts, caps: Caps): string | null {
  const reached = (count: number | null, cap: number): count is number => count !== null && count >= cap;
  if (reached(facts.ciFailures, caps.ciFailures)) return `its pull request has failed CI ${facts.ciFailures} times (the cap is ${caps.ciFailures})`;
  if (reached(facts.compactions, caps.compactions)) return `it has compacted ${facts.compactions} times (the cap is ${caps.compactions})`;
  if (reached(facts.turns, caps.turns)) return `it has used ${facts.turns} turns (the cap is ${caps.turns})`;
  return null;
}

/**
 * THE LIVE SESSIONS WHOSE NEWEST START IS A HAIKU ONE, and the row each was started on: the candidates a tick reads. NEWEST `arm` LINE PER SESSION, NOT PER ROW -- a roster seat
 * is reused across rows, and a row's old arm line naming a seat that now holds another row would make that row's counts the other row's. `live` is the labels herdr lists.
 * @param recordText the claim-orders record, one JSON object per line
 * @param live the session labels that are running now
 */
export function haikuStarts(recordText: string, live: readonly string[]): { session: string; row: number }[] {
  const newest = new Map<string, { row: number; model: string | null }>();
  for (const line of recordText.split("\n").filter(Boolean)) noteArmLine(line, newest);
  return [...newest].filter(([session, { model }]) => live.includes(session) && isHaiku(model)).map(([session, { row }]) => ({ session, row }));
}

function noteArmLine(line: string, newest: Map<string, { row: number; model: string | null }>): void {
  try {
    const entry = JSON.parse(line);
    if (entry.kind === "arm" && typeof entry.session === "string" && Number.isInteger(entry.row)) {
      newest.set(entry.session, { row: entry.row, model: typeof entry.model === "string" ? entry.model : null });
    }
  } catch {
    return;
  }
}

/** What the claim-orders record says about one row's claim. */
export type ClaimRecord = { model: string | null; session: string | null; ciFailures: number; escalated: boolean };

/**
 * ONE ROW'S FACTS FROM THE CLAIM-ORDERS RECORD (`wake.ts`'s `CLAIM_ORDERS_FILE`, one JSON object per line). The NEWEST `arm` line of the row says which model and session started it; the DISTINCT
 * cause keys of its `pr-checks-failing` continuations SINCE THAT LINE are its CI failures; an `escalation` line is the once. A line that is not JSON is skipped: `claimOrdersIn` is the reader that warns about it.
 * A start is a fresh count: reds a previous worker was told of are not this one's, since the cap is about this worker not coping.
 * @param recordText the claim-orders record, one JSON object per line
 * @param row the row whose facts are wanted
 */
export function claimFacts(recordText: string, row: number): ClaimRecord {
  let scan: ClaimScan = { found: { model: null, session: null, ciFailures: 0, escalated: false }, failedHeads: new Set<string>() };
  for (const line of recordText.split("\n").filter(Boolean)) {
    const entry = parseClaimLine(line);
    if (entry !== undefined) scan = noteClaimLine(entry, row, scan);
  }
  return { ...scan.found, ciFailures: scan.failedHeads.size };
}

/** What {@link claimFacts} has read so far: the row's facts, and the distinct cause keys of its CI failures since the newest start. */
type ClaimScan = { found: ClaimRecord; failedHeads: Set<string> };

/**
 * `undefined` when the line is not JSON; the parsed value otherwise.
 * @param line one line of the claim-orders record
 */
function parseClaimLine(line: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

function noteClaimLine(entry: Record<string, unknown>, row: number, scan: ClaimScan): ClaimScan {
  if (entry.kind === "arm" && entry.row === row) return startClaim(entry, scan);
  if (isCiFailingContinuation(entry, row) && typeof entry.causeKey === "string") scan.failedHeads.add(entry.causeKey);
  if (entry.kind === ESCALATION_KIND && entry.row === row) return { ...scan, found: { ...scan.found, escalated: true } };
  return scan;
}

function startClaim(arm: Record<string, unknown>, scan: ClaimScan): ClaimScan {
  const found = { ...scan.found, model: typeof arm.model === "string" ? arm.model : null, session: typeof arm.session === "string" ? arm.session : null };
  return { found, failedHeads: new Set<string>() };
}

function isCiFailingContinuation(entry: Record<string, unknown>, row: number): boolean {
  return entry.kind === "continuation" && entry.claim === `row-${row}` && entry.cause === CI_FAILING_CAUSE;
}

/**
 * A SESSION'S TURNS AND COMPACTIONS FROM ITS TRANSCRIPT TEXT: `claudeTurns` is the billed responses (deduplicated on the message id, as every other figure here is), and a compaction is a
 * record the harness marks `isCompactSummary`, which is how `wakes-per-row.ts` counts them. A transcript with a line that is not JSON counts nothing (`null`s): half a file is a lower
 * bound, and a lower bound must not look like a count.
 * @param text the transcript's text, one JSON record per line
 */
export function transcriptCounts(text: string): { turns: number | null; compactions: number | null } {
  const counted = text.split("\n").filter((entry) => entry.trim() !== "").map((line) => countCompaction(line));
  if (counted.some((c) => c === null)) return { turns: null, compactions: null };
  return { turns: claudeTurns(text).length, compactions: counted.filter((c) => c === 1).length };
}

function countCompaction(line: string): number | null {
  try {
    return JSON.parse(line)?.isCompactSummary === true ? 1 : 0;
  } catch {
    return null;
  }
}

/**
 * The sentence an escalated worker's brief and the row comment carry: who, why, and what is kept.
 * @param given the escalated worker's session and the reason it escalates
 * @param given.session the session that started the row on Haiku
 * @param given.reason the cap that was reached, in words
 */
export function escalationNote({ session, reason }: { session: string; reason: string }): string {
  return `THIS IS A RESTART ON SONNET (#4630). \`${session}\` started this row on Haiku and ${reason}, so it was ended and you replace it, on Sonnet at high effort. `
    + "Its claim, branch and worktree are unchanged and nothing was released: read the row and its pull request, then `git log origin/main..HEAD` and `git status`, and continue from what is there. "
    + "The row keeps its `tier:haiku` label (the reading of how often the tier fails needs it); you are not escalated again.";
}

/**
 * The decision-log line: the same shape `decide` writes (`use`, `id`, `via`, `fellBack`, `reason`, `at`), with `via: none` because nothing was asked of a provider.
 * @param given the escalated row, why it escalates and when
 * @param given.row the row that escalates
 * @param given.reason the cap that was reached, in words
 * @param given.at the time of the decision
 */
export function escalationLogLine({ row, reason, at }: { row: number; reason: string; at: number }): Record<string, unknown> {
  return { use: ESCALATION_USE, id: `row-${row}`, via: "none", fellBack: false, outcome: "escalate", reason, at };
}
