/**
 * The handoff queue is append-only on both sides: nothing rewrites the file, so no writer can drop a line another writer put there.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { readReviewerRegistry } from "../work-gate/causes/org-health-reviewer-auth.ts";
import { rows } from "../plugins/rows.ts";
import { firstLine } from "../agents/herdr-agents.ts";
import { seatRunKeys } from "../seat/seat-retire-reset.ts";
import { reviewerPathsFrom } from "./reviewer-tokens-and-checkouts.ts";
import { defaultGh } from "./exit-and-limits.ts";
import { defaultRun, removeReviewCheckout } from "../reviewer/reviewer-gate-sync.ts";
import { codeRepositoryOf } from "../ticket-mode/reviewer-gate/repository-scopes.ts";
export { didCloseReviewerAsync, closeReviewer, workspaceIdsOf, workspaceIdsOfAsync } from "../ticket-mode/reviewer-gate/reviewer-workspaces.ts";
export type { ReviewerInstance } from "./reviewer-teardown.ts";
export { endFinishedReviewers, observeOpenReviewer, restoredReviewers } from "./reviewer-teardown.ts";
import { endFinishedReviewers, restoredReviewers } from "./reviewer-teardown.ts";
import { HANDOFF_STALE_MS } from "../ticket-mode/seat-prompt/handoff-queue.ts";
export { FYI_STALE_MS, HANDOFF_QUEUE_FILE, HANDOFF_STALE_MS, declaresDecision, deliveredId, dropHandoffs, handoffId, handoffQueuePath, isLeadSeat, ledgerPathFrom, queueHandoff, readHandoffs, sessionsFile } from "../ticket-mode/seat-prompt/handoff-queue.ts";

/** `listingIsComplete` moved to `./herdr-agents.ts` (#2747), which `claim-stall.ts` needs too; imported above and re-exported below. */

/**
 * The reviewer teardown with its real dependencies, called by `work-tick` on every tick beside {@link tearDownSpares}
 * and for the same reason: a merge produces no order, so a quiet gate is the tick a finished instance needs ending.
 * Reports and never throws.
 *
 * @param agents the labelled panes on the listing
 * @param ledgerPath the seat's ledger, from which the reviewer registry and logs are located
 * @param say where the progress lines go, stderr by default
 */
export function tearDownReviewers(agents: { label: string; status: string; }[], ledgerPath: string, say: (line: string) => void = (line) => process.stderr.write(line)) {
  try {
    endAndReport({ agents, ledgerPath, say });
  } catch (err) {
    say(`reviewer teardown FAILED (${firstLine(err)}): no reviewer instance was ended this tick.\n`);
  }
}

function endAndReport({ agents, ledgerPath, say }: { agents: { label: string; status: string; }[]; ledgerPath: string; say: (line: string) => void }): void {
  const paths = reviewerPathsFrom(ledgerPath);
  const before = readReviewerRegistry(paths.registry);
  if (Object.keys(before).length === 0 && restoredReviewers(agents, before).length === 0) return;
  const appendTo = (path: string) => (line: object) => writeFileSync(path, `${JSON.stringify(line)}\n`, { flag: "a" });
  const { ended, cleared, registry } = endFinishedReviewers(agents, { registry: before, now: Date.now(),
    run: defaultRun, prState: pullRequestState, removeCheckout: (session, pr, key) => removeReviewCheckout({ session, pr, key }),
    warn: (line) => say(`${line}\n`), record: appendTo(paths.endings), recordAbsence: appendTo(paths.absences),
    endRuns: (session) => endSeatRuns(ledgerPath, session) });
  writeFileSync(paths.registry, `${JSON.stringify(registry)}\n`);
  reportEndings({ ended, cleared, say });
}

function reportEndings({ ended, cleared, say }: { ended: string[]; cleared: string[]; say: (line: string) => void }): void {
  for (const session of ended) say(`ENDED ${session}: its pull request is no longer open\n`);
  for (const session of cleared) say(`CLEARED ${session}: its pull request is open and it is gone from herdr -- the next tick starts a fresh one\n`);
}

/**
 * `open`, `closed` (merged pulls are closed too) or `null` for anything GitHub would not say -- REST, so the
 * per-tick lookup spends the CORE pool and not the GRAPHQL one the gate already leans on. A pull request of another
 * repository is asked of THAT repository (`key`), and a key the declaration does not list is unreadable, not the primary's.
 *
 * @param pr the pull request's number
 * @param key the repository the pull request is in, empty for the primary one
 */
function pullRequestState(pr: number, key: string = ""): string | null {
  try {
    return pullStateOf({ pr, key });
  } catch {
    return null;
  }
}

function pullStateOf({ pr, key }: { pr: number; key: string }): string | null {
  const repo = codeRepositoryOf(key);
  if (repo === null) return null;
  return rows().pullStateWordOf({ repo, number: pr, run: defaultGh });
}

/**
 * THE RUNS OF A RETIRED SEAT'S CAUSES END WITH IT (agent-org#1392): one RESET line for each cause the seat owns that has a run in the
 * ledger. The ledger stays append-only, so the six deliveries that capped the cause are still there, read before the reset.
 *
 * @param ledgerPath the ledger the runs are read from and appended to
 * @param session the seat whose causes end
 */
export function endSeatRuns(ledgerPath: string, session: string) {
  for (const key of seatRunKeys(session, deliveryCounts(ledgerPath))) writeFileSync(ledgerPath, `${Date.now()}\t${RESET}\t${key}\n`, { flag: "a" });
}

/**
 * The orders worth delivering, given what has already been delivered.
 *
 * THE LEDGER IS KEYED ON `causeKey`, WHICH `work-gate` DERIVES FROM GITHUB STATE ALONE. That is what makes
 * the gate safe to run every two minutes: the same unreviewed PR at the same head produces the same key on
 * every tick, so it wakes a reviewer ONCE and stays quiet until the head moves or the verdict lands. A
 * ledger keyed on anything this script chose -- a timestamp, a counter -- would re-wake on every tick and
 * reproduce the burn it exists to stop.
 *
 * An undelivered cause costs nothing to lose, since the next tick re-derives it from the same state. An author's prompt has no second copy, which is why `deliver`'s refusal path can afford to drop a cause and `prompt-session.ts`'s could not. The delivered line is the receipt: an order stays queued until herdr has accepted it, so a crash between delivering and retiring re-delivers rather than loses.
 *
 * @param orders the derived orders, each with its cause key
 * @param delivered the cause keys already delivered
 */
export function undelivered<T extends {causeKey: string}>(orders: T[], delivered: Set<string>): T[] {
  const seen: Set<string> = new Set();
  return orders.filter((order) => {
    if (delivered.has(order.causeKey) || seen.has(order.causeKey)) return false;
    seen.add(order.causeKey);
    return true;
  });
}

/**
 * One order per line, as `work-gate` writes them. A malformed line is a refusal, never a skipped order.
 *
 * @param text the orders file's content, one JSON order per line
 */
export function parseOrders(text: string): { session: string; causeKey: string; prompt: string; }[] {
  return text.split("\n").filter((line) => line.trim() !== "").map((line) => {
    const order = JSON.parse(line);
    if (typeof order.session !== "string" || typeof order.causeKey !== "string"
      || typeof order.prompt !== "string") {
      throw new Error(`wake: order is missing session/causeKey/prompt: ${line.slice(0, 120)}`);
    }
    return order;
  });
}

/**
 * Is there nothing for this tick to deliver?
 *
 * EXTRACTED SO IT CAN BE PINNED, because getting it wrong is silent in exactly the way this whole change
 * is about. `main` used to exit QUIET on an empty stdin alone -- and the case a queued order exists for is
 * a reviewer busy REVIEWING, which is very often a tick with nothing else outstanding. Reading an empty
 * stdin as an empty org would have held the order back precisely when it was the only work there was,
 * after `prompt-session` had already told its author that something would deliver it.
 *
 * @param orders the derived orders this tick would deliver
 * @param handoffs the authored orders still queued
 */
export function nothingToDeliver(orders: readonly unknown[], handoffs: readonly unknown[]): boolean {
  return orders.length === 0 && handoffs.length === 0;
}

export function staleHandoffs<T extends {queuedAt?: number}>(handoffs: readonly T[], now: number = Date.now()): T[] {
  return handoffs.filter((h) => now - Number(h.queuedAt ?? 0) >= HANDOFF_STALE_MS);
}

/**
 * How long a JUDGMENT cause's answer stands before the question may be asked again.
 *
 * THIS REPLACES "NEVER", AND THE MEASUREMENT IS WHY (2026-09-18, four hours after #1699 shipped it).
 * Six agents sat idle with 22 promotable backlog rows behind an EMPTY Ready queue, because
 * `product-manager/ready-queue-empty/22` had last been delivered at 08:52 and a judgment cause that
 * never expires is a cause that never fires again. The queue then drained, refilled and drained -- three
 * different situations -- while the key stayed byte-identical, because its discriminator is the BACKLOG
 * depth and that barely moves. #1699's claim was that "the causeKey carries the state, so an unchanged
 * key is an unchanged question". For `lane-backlog-unpromoted` that is true. For `ready-queue-empty` it
 * is FALSE: the key carries what is behind the shelf, not what is on it.
 *
 * DURABLE IS NOT ETERNAL, and that is the whole correction. A judgment made about a queue at 08:52 is
 * not evidence about the same queue at 13:00; it is evidence about a morning that has since turned over.
 * So the answer still stands -- for a window long enough that nobody is re-asked while their conclusion
 * is fresh -- and then the question is live again.
 *
 * TWO HOURS, from #1699's own measurement rather than from taste. `orchestrator`'s six futile turns
 * about #1564 spanned exactly two hours at the twenty-minute expiry; one re-ask in that span instead of
 * six keeps all but a sixth of what #1699 bought, and the cost of being wrong is now a two-hour idle
 * window rather than a permanent one. The failure this replaces had no upper bound at all.
 */
export const JUDGMENT_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * How many times each causeKey has been delivered IN ITS CURRENT RUN -- since the last `RESET`, which
 * `endedRuns` writes when a cause stops being emitted. See that function for why a run, and not a time
 * window, is the unit.
 *
 * Still not time-bounded WITHIN a run: the question is "is this cause stuck", and a row re-offered every
 * twenty minutes since yesterday is exactly the case worth seeing. Reading only the live window would
 * report 1 for a cause on its fortieth attempt.
 *
 * A quiet spell also ends a run, which needs the time each key was last delivered.
 *
 * @param path the ledger file
 * @param read how the file is read, `readFileSync` by default
 */
export function deliveryCounts(path: string, read: (p: any, enc: any) => any = readFileSync): Map<string, number> {
  const counts: Map<string, number> = new Map();
  const lastAt: Map<string, number> = new Map();
  const raw = ledgerTextOf(path, read);
  if (raw === null) return counts;
  for (const line of raw.split("\n")) countLine({ counts, lastAt, line });
  return counts;
}

function ledgerTextOf(path: string, read: NonNullable<Parameters<typeof deliveryCounts>[1]>): string | null {
  try {
    return String(read(path, "utf8"));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return null;
    throw err;
  }
}

function countLine({ counts, lastAt, line }: { counts: Map<string, number>; lastAt: Map<string, number>; line: string }): void {
  const text = line.trim();
  if (!text) return;
  const tab = text.indexOf("\t");
  const key = ledgerKeyOf(tab === -1 ? text : text.slice(tab + 1));
  if (!key) return;
  if (countMarker(counts, key)) return;
  const at = tab === -1 ? NaN : Number(text.slice(0, tab));
  counts.set(key, startsNewRun(at, lastAt.get(key)) ? 1 : (counts.get(key) ?? 0) + 1);
  if (Number.isFinite(at)) lastAt.set(key, at);
}

/**
 * Does this delivery begin a new run -- i.e. was nobody told for longer than `RUN_IDLE_RESET_MS`?
 *
 * Extracted from `deliveryCounts`, which reached `complexity` 16 with it inline. An undated line (no
 * timestamp) can never start a run: unknown age is not evidence of silence.
 *
 * @param at when the delivery was made, NaN for a line with no timestamp
 * @param previous when the key was last delivered, undefined if never
 */
function startsNewRun(at: number, previous: number | undefined) {
  if (!Number.isFinite(at) || previous === undefined) return false;
  return at - previous > RUN_IDLE_RESET_MS;
}

/**
 * The causeKey out of what follows a ledger line's timestamp, WHATEVER ELSE THE LINE CARRIES (#2226).
 *
 * A line is `<epochMs>\t<causeKey>[\t<recipient>]`, or `<epochMs>\tRESET\t<causeKey>`,
 * `<epochMs>\tESCALATED\t<causeKey>` or `<epochMs>\tVOIDED\t<causeKey>\t<deliveredAt>` (the three markers). The recipient is
 * evidence and never identity: a reader that took everything after the first tab as the key would count
 * `k\tworker-judge` and `k\tworker-tooling` as two causes, and the dedupe this ledger exists for would go.
 *
 * @param rest what follows a ledger line's timestamp
 */
export function ledgerKeyOf(rest: string): string {
  const fields = rest.split("\t");
  return fields[0] === RESET || fields[0] === ESCALATED || fields[0] === VOIDED ? fields.slice(0, 2).join("\t") : fields[0];
}

/**
 * The three markers, as they bear on a COUNT: returns whether `key` was one (and so is not a delivery).
 *
 * A RESET ENDS A RUN AND STARTS THE COUNT AGAIN AT ZERO, rather than removing anything. The ledger stays append-only, so what happened is
 * still readable -- six deliveries, a reset, then two more says something a bare `2` cannot. An ESCALATED line is an alarm, not a delivery
 * (see `escalatedKeys`). A VOIDED line is a delivery that DID NOT HAPPEN (#2470): the count goes back to where it was, so the re-send that
 * follows a restart replaces the killed delivery in the run instead of being a seventh of a six-delivery breaker.
 *
 * @param counts the delivery count of each key, changed in place
 * @param key the ledger key of one line
 */
function countMarker(counts: Map<string, number>, key: string): boolean {
  if (key.startsWith(`${RESET}\t`)) counts.set(key.slice(RESET.length + 1), 0);
  else if (key.startsWith(`${VOIDED}\t`)) {
    const voided = key.slice(VOIDED.length + 1);
    counts.set(voided, Math.max(0, (counts.get(voided) ?? 0) - 1));
  } else return key.startsWith(`${ESCALATED}\t`);
  return true;
}

/**
 * The marker that ends a run of deliveries. A ledger line is `<epochMs>\tRESET\t<causeKey>`.
 *
 * WHY A MARKER AND NOT A DELETION: this ledger is the only record of what the org was told and when, and
 * the 2026-09-18 incident was diagnosed by reading it. Rewriting history to fix a counter would have
 * removed the evidence for the next diagnosis.
 */
export const RESET = "RESET";

/**
 * The marker that says a delivery NEVER ARRIVED (#2470). A ledger line is `<epochMs>\tVOIDED\t<causeKey>\t<deliveredAt>`, and it takes back
 * the delivery stamped `deliveredAt`: the cause is offered again on the next tick as if that delivery had not happened, and the run's
 * count does not include it. APPEND-ONLY, like every other marker, because this ledger is the only record of what the org was told and a
 * rewrite would remove the evidence for the diagnosis that wrote it.
 */
export const VOIDED = "VOIDED";

/**
 * The marker that says a run's breaker trip has been ESCALATED. A ledger line is `<epochMs>\tESCALATED\t<causeKey>`.
 *
 * WHY THE LEDGER: it is already the append-only record of what the org was told, `RESET` already ends a run in it,
 * and a marker beside `RESET` costs no `gh` call. The alternative -- reading the label's removal from the row's
 * events -- costs a call per escalated row per tick and cannot tell the gate's own removal from a person's.
 */
export const ESCALATED = "ESCALATED";

/**
 * How long a run of deliveries may stand before a quiet spell ends it by itself.
 *
 * THE RESET THAT `endedRuns` CANNOT GIVE A STANDING ROW. A run ends when a cause STOPS BEING EMITTED --
 * which worked while `lane-backlog-unpromoted` was keyed on a COUNT (`.../ceo/3`), because any row
 * entering or leaving the lane changed the key, ended that run and reset the counter as a side effect.
 *
 * #1799 was right that the count key re-litigated a judgment every time an unrelated row moved, and
 * 2026-09-20's fix re-keyed it per row (`.../row-1234`). THE CHURN THAT WAS REMOVED WAS ALSO THE THING
 * KEEPING THE COUNTER FRESH. A per-row key is stable for as long as the row exists, so the run never
 * ends, `MAX_DELIVERIES` is reached once and the cause is silent FOREVER.
 *
 * Measured 2026-09-21: `ceo/lane-backlog-unpromoted/row-1234` -- 6 deliveries, ZERO resets, capped and
 * unreachable, while the old count-keyed entries in the same ledger carry RESETs throughout. One fix
 * created the other's failure, in the same file, one day apart.
 *
 * SO A RUN ALSO ENDS ON TIME. Not on the cause going away -- on nobody having been told for this long.
 * It is TWICE `JUDGMENT_TTL_MS`, so it can only fire after the cause has had a whole extra window in which
 * to be re-offered and was not: it measures DELIVERY silence, not cause silence.
 *
 * IT WAS EQUAL TO `JUDGMENT_TTL_MS` FOR A WHILE, WHILE THIS SENTENCE CLAIMED "DELIBERATELY LONGER" (#2227).
 * A judgment cause is re-offered on the first tick whose gap REACHES the TTL, and the reset needs a gap
 * that STRICTLY EXCEEDS this number -- so a gap of exactly two hours re-offered the cause AND failed to
 * reset the run. On a tick grid that divides two hours (the shipped timer is every two minutes) every gap
 * lands on that boundary and the breaker trips after six; add a minute of drift and each gap resets the
 * run, so a standing judgment cause NEVER escalated. Same cause, same wait, opposite outcomes, decided by
 * `7200000` against `7200001`. The direction taken is the one the sentence promised, not the opposite: a
 * reset SHORTER than the TTL would make every re-offer a new run and the breaker decorative for the
 * judgment half of `CAUSES`. It is derived from `JUDGMENT_TTL_MS` rather than written as a second number
 * so the two cannot be edited apart, and `wake.test.ts` pins the relationship on the boundary.
 *
 * WHAT A HEALTHY STANDING WAIT NOW COSTS: a judgment cause whose state never changes is offered every
 * two hours and escalates to `ceo` (`answer:ceo`, #2636) on its sixth delivery, about ten hours after its first, whatever
 * the tick grid does. Before this it did so only on a lucky grid. That is the breaker working as
 * `MAX_DELIVERIES` describes -- an answer given six times and not acted on is worth `ceo`'s attention.
 *
 * This does not weaken the breaker. A cause that is genuinely stuck still trips after six, still
 * escalates to `ceo`, and still costs at most three deliveries an hour.
 */
export const RUN_IDLE_RESET_MS = 2 * JUDGMENT_TTL_MS;

