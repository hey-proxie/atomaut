/**
 * The `blocker-cleared` cause (#2027): the reading that finds the claim holders whose declared blockers all closed, and the order that tells each one its row is theirs again.
 */
import { CLAIM_LABEL } from "../../../claims/claim-labels.ts";
import { todayIso, ANSWER_PREFIX } from "../../../holds/waiting-condition.ts";
import { subjectMention, subjectRef } from "../../../review/review-attribution.ts";
import { clearingAskWindow, holderWaitingOn, staleClearing } from "../../causes/rows-blocker-cleared.ts";
import type { BlockerClearedDrop } from "../../rows-blocker-cleared.types.ts";
import { rowsWithOpenPr } from "../../../work-gate.ts";
import { MAX_ROW_ORDERS_PER_TICK, declaredBlockers, labelsOf, sessionOf } from "../../vocabulary.ts";

/**
 * THE GATE COULD SEE A ROW BECOME RUNNABLE AND HAD NOBODY TO TELL -- #2027.
 *
 * MEASURED 2026-09-22. PR #1957 merged at 21:26:01Z and closed #1948 one second later, leaving #1908 --
 * `in-progress`, `session:worker-capture` -- with every blocker closed and six rows queued behind it. The
 * `work:gate` run 31 minutes later emitted NO CAUSE FOR `worker-capture` AT ALL. `ready-row-unclaimed`
 * skips it (claimed, and not `ready`), and every other cause addresses a session that does NOT hold the
 * row: the whole causal vocabulary was written for the unclaimed pool.
 *
 * `prompt:session` IS NOT THE FALLBACK. It refused with `NOT PROMPTED: "worker-capture" is working`, and
 * at the time a refused prompt was dropped rather than queued. What actually delivered the news was
 * `answer:worker-capture` applied to #1908 BY HAND -- a label meaning "someone owes you an answer"
 * pressed into service as "your work is unblocked", two meanings in one namespace, which is the exact
 * collision `row-file.ts`'s own header records for `session:`.
 *
 * ONCE PER ROW PER CLEARING, AND THE KEY IS THE SET THAT CLEARED. `fleetBatchOrders` learned this from
 * #1799: a key that names the state re-fires when the state moves and stays quiet while it does not. So
 * the closed blockers' numbers are IN the key -- the same row blocked again on a new row and cleared
 * again is a NEW question and reaches its holder, while an unchanged clearing is one order, not one every
 * tick.
 *
 * A ROW WITH NO BLOCKER AT ALL IS NOT A CLEARING. `blockedBy.nodes` empty means nothing ever blocked it,
 * and every claimed row in the tracker would otherwise be announced as freshly unblocked on the first
 * tick after this shipped -- a cause that fires on every member of its population the day it lands is
 * noise, and noise is how a real signal gets filtered out.
 *
 * AND NEITHER IS A ROW STILL WAITING ON SOMETHING ELSE. `waitingOn` is asked in full, so a row whose
 * `blockedBy` cleared while its `Not-before:` is still in the future, or which owes an answer, is not
 * announced as runnable. The rule this file already applies to the offer path applies here: a declared
 * wait shelves the row, and the LAST of a row's conditions to clear is the one that frees it.
 *
 * AND NOT A ROW THE FLEET HOLDS (#2186). This asks `fleetWaitingOn`, not `waitingOn`, because the split
 * between them was drawn for the OFFER path -- whether a row is reachable by the engineer pool -- and this
 * cause is not that: it addresses the session that already holds the row and says "PICK IT BACK UP". For
 * that caller a live `Fleet-hold-until:` is as disqualifying as an open `blockedBy` edge. Measured
 * 2026-09-23: #2114's holder was woken at 15:37Z for a row the fleet held until 22:00Z, while the same
 * tick's shelf line said so. The hold clears itself, so the order goes out the tick after it passes.
 *
 * AND NOT A HOLDER WHO HAS ALREADY RESUMED (#2161). An open pull request whose `Closes:` names the row is
 * the holder's own answer to this cause: they picked the row back up, built it and opened the PR, and
 * "PICK IT BACK UP" is then a question with a known answer. Measured 2026-09-23 on three rows: 6m56s past a
 * green draft (#2031), 1m47s (#2145), and 2m24s after APPROVED and in the merge queue (#2170) -- and
 * because this is an ACTION cause `wake`'s twenty-minute expiry re-offers it for as long as the key still
 * matches, so the bound is `MAX_DELIVERIES` and reaching it labels a built, green row `needs:chairman`.
 * THE PR IS THE DISCRIMINATOR, on `worker-judge`'s argument on the row: an open PR means ACTED ON. `prs` is the read
 * `draftOrder` already made, so the narrowing spends no call and does not touch `GH_READS`. #3451 OVERTURNED THE SECOND HALF of that
 * argument, "a claim timestamp is not one": a claim is REFUSED while a `blockedBy` edge is open, so a holder that claimed after
 * the last blocker closed was told by the claim itself, and "abandoned after claiming" is `claim-stall`'s to find, not this
 * cause's (#3390: claimed 101 s after the clearing, woken 91 minutes later, 1 min 46 s after its PR opened). `claimFacts` carries
 * what the claim-stall tick already read, and a drop is returned with its reason beside the orders -- see `staleClearing`.
 *
 * #2741: A CLEARING THAT DOES NOT RECUR BACKS OFF THE SAME WAY `unclaimedBlockerClearedOrders` DOES.
 * `closings` says when each blocker closed, and the causeKey then carries `promotionAskWindow`'s suffix
 * exactly as that function's does -- one ask at once, again at 6h and 24h, then every 72h for ever. A
 * `Not-before:`/`answer:`/`blockedBy` cycle that changes nothing about the row does not reopen the first
 * window: #1756 escalated twice in one day because the pre-#2741 key never changed and this is an ACTION
 * cause, so answering `answer:ceo` correctly reset the counter and the twenty-minute expiry rebuilt the
 * same six deliveries from zero. WITHOUT `closings` (`null`, or an old caller) every ask is the unstaged
 * first one, which is the behaviour before this backoff existed and what a refused read must fall back to.
 *
 * INCIDENT BEHIND THE ORDER'S TEXT (moved out of it, #3444: the agent reading the order cannot use it):
 * no other cause addresses a session that already holds a row. On 2026-09-22 #1908's last blocker closed at 21:26:02Z, the next tick said
 * nothing to `worker-capture`, and six rows sat behind it until a label meant for something else was applied by hand.
 *
 * @param rows every open row
 * @param options the dates, the clock and the reads this cause takes BEYOND `rows` itself, bundled so the function keeps at most three parameters (`max-params`)
 * @param [options.today] the ISO date the declared-field waits are read against
 * @param [options.nowMs] the clock a timestamped hold is read against, injected so a test moves time
 * @param [options.openPrs] `readPrs`'s open pull requests. OMITTED MEANS "NOT ASKED", and the cause then behaves exactly as before #2161: it fails toward telling the holder, never toward silence
 * @param [options.closings] `readRecentlyClosed`'s map, or `null` for "not asked or refused" -- see this function's own header for what that falls back to
 * @param [options.claimFacts] (#3451) the claim-stall tick's reading of every claimed row (`onFacts`). OMITTED MEANS NOT ASKED (no drop, no line); `null` is a tick that read no claim, which keeps every order and says so
 * @returns `drops` are the orders NOT emitted and why; `log` is every line the tick prints about them
 */
export function blockerClearedReading(rows: any[], { today = todayIso(), nowMs = Date.now(), openPrs = [], closings = null, claimFacts }: BlockerClearedOptions = {}): BlockerClearedReadingResult {
  const reading: BlockerClearedReadingResult = { orders: [], drops: [], log: [] };
  const seams: ClearedSeams = { resumed: rowsWithOpenPr(openPrs), today, nowMs, closings, claimFacts };
  for (const row of rows ?? []) {
    if (addClearedRow(reading, row, seams)) break;
  }
  return reading;
}

type BlockerClearedSeams = { openPrs?: any[]; closings?: Map<number, number> | null; claimFacts?: import("../../claim-stall-tick/claim-row-readings.types.ts").ClaimFactsOfTick | null; };

type BlockerClearedOptions = BlockerClearedSeams & { today?: string; nowMs?: number; };

type BlockerClearedReadingResult = {
  orders: { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; }[];
  drops: BlockerClearedDrop[]; log: string[];
};

function addClearedRow(reading: BlockerClearedReadingResult, row: any, seams: ClearedSeams): boolean {
  const outcome = clearedOutcomeFor(row, seams);
  if (outcome === null) return false;
  reading.log.push(...outcome.log);
  if (outcome.drop !== null) {
    reading.drops.push(outcome.drop);
    return false;
  }
  reading.orders.push(outcome.order!);
  return reading.orders.length >= MAX_ROW_ORDERS_PER_TICK;
}

/** The per-row readings `blockerClearedReading` hands to `clearedOutcomeFor`. */
type ClearedSeams = {
  resumed: (row: any) => boolean;
  today: string;
  nowMs: number;
  closings: Map<number, number> | null;
  claimFacts?: import("../../claim-stall-tick/claim-row-readings.types.ts").ClaimFactsOfTick | null;
};

/** What ONE row gives `blockerClearedReading`: the lines to print, the drop when the clearing is stale, the order when it is not. */
type ClearedOutcome = {
  log: string[];
  drop: BlockerClearedDrop | null;
  order: ReturnType<typeof blockerClearedReading>["orders"][number] | null;
};

/**
 * What ONE row gives `blockerClearedReading`, or `null` when the row is not a claim holder this cause may
 * order on: no session, no claim label, no declared blockers, resumed by an open pull request, still
 * waiting on something else, or between ask windows.
 *
 * THE LINE THAT MAKES `cleared` MEAN CLEARED is `holderWaitingOn`: `waitingOn` reports an OPEN `blockedBy`
 * node before anything else, so passing it is what proves every declared number above is closed -- and it
 * covers the other conditions in the same breath, which is why `declaredBlockers` does not re-ask.
 *
 * @param row the open row
 * @param seams the row's claim-holder readings: `resumed` from `rowsWithOpenPr`, the declared waits' `today` and `nowMs`, the clearing windows' `closings`, and the claim-stall tick's `claimFacts`
 * @returns the lines, the drop and the order for the row, or `null` when the row is skipped
 */
function clearedOutcomeFor(row: any, seams: ClearedSeams): ClearedOutcome | null {
  const session = sessionOf(row);
  const cleared = declaredBlockers(row);
  if (!session || !labelsOf(row).includes(CLAIM_LABEL) || cleared === null) return null;
  if (seams.resumed(row)) return null;
  if (holderWaitingOn(row, seams.today, seams.nowMs)) return null;
  const window = clearingAskWindow(cleared, seams.nowMs, seams.closings);
  if (!window) return null;
  const causeKey = `${session}/blocker-cleared/row-${subjectRef(row.repoKey, row.number)}/${cleared.join(".")}${window.suffix}`;
  const verdict = staleClearing({ row, cleared, causeKey, closings: seams.closings, claimFacts: seams.claimFacts, nowMs: seams.nowMs });
  return verdict.drop === null ? { log: verdict.log, drop: null, order: blockerClearedOrderOf({ row, session, cleared, causeKey }) } : { log: verdict.log, drop: verdict.drop, order: null };
}

/**
 * The `blocker-cleared` order for one row whose clearing passed every check: the holder is told the row is
 * theirs again, and what to say in a FIELD if it is still not runnable.
 *
 * @param seams the row and its cleared reading
 * @param seams.row the open row
 * @param seams.session the row's session, from `sessionOf`
 * @param seams.cleared the numbers of the blockers that closed
 * @param seams.causeKey the dedup key `wake`'s ledger sees
 * @returns the order
 */
function blockerClearedOrderOf({ row, session, cleared, causeKey }: { row: any; session: string; cleared: number[]; causeKey: string; }): ReturnType<typeof blockerClearedReading>["orders"][number] {
  return {
    session,
    cause: "blocker-cleared",
    subject: `row-${subjectRef(row.repoKey, row.number)}`,
    discriminator: cleared.join("."),
    prompt: blockerClearedPrompt(row, cleared),
    causeKey,
  };
}

/**
 * The `blocker-cleared` order's prompt: the row is the holder's again and is no longer blocked, and what
 * to say if it is still not runnable.
 *
 * @param row the open row
 * @param cleared the numbers of the blockers that closed
 * @returns the prompt
 */
function blockerClearedPrompt(row: any, cleared: number[]): string {
  return `${subjectMention(row)} IS YOURS AND IS NO LONGER BLOCKED. Every row it declared a dependency on `
    + `is now closed: ${cleared.map((n) => `#${n}`).join(", ")}.\n`
    + "PICK IT BACK UP; you already hold the claim, so nothing else will offer it.\n"
    + "IF IT IS STILL NOT RUNNABLE, say so in a FIELD, not a comment: "
    + `\`gh issue edit ${row.number} --add-blocked-by <n>\`, a \`Not-before: YYYY-MM-DD\` line, or `
    + `\`${ANSWER_PREFIX}<session>\` if you wait on a decision. Each clears itself.`;
}

