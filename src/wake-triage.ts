/**
 * Split out of `src/wake.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: PROMPT_SCREENS, escalatedClaim, escalatedRoutes, finishTick, noteRaisedPrompt, orderStallOrdersNow, queuedWorkOf, recentlyVoidedKeys, relaneFacts. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { type Routed } from "./engineer-route.ts";
import { ESCALATION_KIND } from "./engineer-escalation.ts";
import { SIGNALS } from "./org-health/thresholds.ts";
import { orderStallReading } from "./org-health/overdue-readings.ts";
import { orgHealthOrders } from "./org-health/fleet-build-readings.ts";
import { REPO } from "./project-identity.ts";
import { rows } from "./plugins/rows.ts";
import type { AccountLimit } from "./account-limit.ts";
import { claimRecordOf } from "./claim-record.ts";
import { readAgents } from "./herdr-agents.ts";
import { persistentRoles } from "./project-roles.ts";
import { escalationMemory, settleEndedOrders } from "./wake/ci-class-and-spares.ts";
import { MAX_DELIVERIES } from "./wake/fyi-delivery-and-limits.ts";
import {
  deferralAges, escalateStuck, readDeferralHistory, readTextOrNull, refusalReport,
  stalledOrdersOf, startBudgetDeferrals,
} from "./wake/merge-queue-wait.ts";
import { START_BUDGET_MS } from "./wake/pull-request-spawn-orders.ts";
import { EXIT, guardedGh } from "./wake/exit-and-limits.ts";
import { backlogReport, dropExpiredFyis, foldFyis, handoffBacklog } from "./wake/fyi-queue.ts";
import { type RouteKey } from "./wake/release-line-and-seats.ts";
import { VOIDED, isLeadSeat, readHandoffs } from "./wake/seat-reset.ts";
import { deliverHandoffs, dropUnknownHandoffs, holderOf } from "./wake/session-endings.ts";

/**
 * THE SCREENS THAT STOP A PANE UNTIL A PERSON ANSWERS (#3458), each as the words that must ALL be on the visible screen at once. One phrase alone is
 * not enough -- `git status` prints "working directory clean" in a healthy pane -- so a prompt is its heading AND one of its choices. THESE ARE
 * CODEX'S AND CLAUDE'S WORDS AS THE ROW QUOTES THEM, NOT A CAPTURE: both panes were closed before anyone read them, and a picker cannot be raised on
 * demand here. A reword upstream makes this a silent miss, so each prompt is ONE ROW and the miss is a one-line fix with `PROMPT_SCREENS`' test beside it.
 */
export const PROMPT_SCREENS = Object.freeze([
  { name: "Codex's working-directory picker", all: [/working directory/i, /(?:use|resume)[^\n]*(?:session|current) directory/i] },
  { name: "a trust prompt", all: [/do you trust (?:the )?(?:files|contents)/i, /(?:yes,? (?:proceed|continue|trust))|(?:\b1\.\s*yes\b)/i] },
]);

/**
 * The handoffs still waiting to be delivered: the ones for a seat that has ended or is unknown are settled and dropped first, and the FYIs held
 * or expired are sorted out. The backlog is said here, before this tick delivers anything.
 */
export function queuedWorkOf(handoffs: ReturnType<typeof readHandoffs>, agents: NonNullable<ReturnType<typeof readAgents>>,
  { roster, ledgerPath, queuePath, accountPause }: { roster: string[]; ledgerPath: string; queuePath: string; accountPause: AccountLimit | null; }) {
  // agent-org#1416: AN ORDER FOR A SESSION THE ORG HAS NOT KNOWN FOR A BOUND IS DROPPED HERE, before it reaches the backlog, the stale report or the delivery,
  // which is where it was named `UNDELIVERED` on every tick. Never while the account is paused (`accountPause`): a paused seat is waiting, not unknown.
  const endedSettled = settleEndedOrders(handoffs, agents, { queuePath, ledgerPath });
  const unknownDropped = dropUnknownHandoffs(endedSettled, { agents, roster, isLead: isLeadSeat, holder: holderOf, post: guardedGh, queuePath, paused: accountPause !== null });
  for (const line of unknownDropped.lines) process.stderr.write(line);
  const queued = unknownDropped.kept;
  // #3562: AN FYI NEVER WAKES A LEAD SEAT. It is held until the seat's next real order and rides in it, and one past the bound is dropped here, before it
  // can reach the backlog the tick reports to `ceo`: an order that waits BY DESIGN is not a stalled one.
  const fyis = foldFyis(queued);
  dropExpiredFyis(fyis.expired, queuePath);
  const waiting = fyis.deliver;
  const backlog = handoffBacklog(waiting);
  for (const line of backlogReport(backlog, agents)) process.stderr.write(line);
  return { waiting, fyis, backlog };
}

/**
 * The tick's report and exit, after everything was delivered: the breaker's alarm for a cause offered `MAX_DELIVERIES` times and still true,
 * and the list of orders that had nowhere to go. THE BREAKER'S ALARM: printing `STUCK` and stopping is what let two of `ceo`'s causes go silent for
 * over half an hour with every session idle -- see `escalateStuck`.
 */
export function finishTick({ handed, sent, gateRefused, stuck, outaged, ledgerPath, unavailable, settled = [] }: {
        handed: ReturnType<typeof deliverHandoffs>; sent: string[]; gateRefused: string[]; stuck: string[];
        outaged: string[]; ledgerPath: string; unavailable: (label: string) => string | null; settled?: string[];
    }): never {
  const refused = [...handed.refused, ...gateRefused];
  for (const line of [...handed.sent, ...sent]) process.stdout.write(`WOKE ${line}\n`);
  // #3568: an order for a seat that ended this tick is said, and is not "nowhere to go": the exit is not touched by it.
  for (const line of [...(handed.settled ?? []), ...settled]) process.stderr.write(`${line}\n`);
  for (const line of stuck) process.stderr.write(`STUCK ${line}\n`);
  escalateStuck(stuck, undefined, undefined, escalationMemory(ledgerPath, unavailable));
  if (stuck.length > 0) {
    process.stderr.write(`${stuck.length} cause(s) have been offered ${MAX_DELIVERIES}+ times and are `
      + "still true. They are NOT being retried: something about the row, the prompt or the session is "
      + "wrong, and another delivery would only make the log busier.\n");
    process.exit(EXIT.ATTENTION);
  }
  if (outaged.length > 0) {
    // #2685: ONE OUTAGE, REPORTED ONCE, NEVER HANDED TO `escalateStuck` -- which would otherwise label as
    // many rows `answer:ceo` as there are causes, blaming each one for what is really GitHub's reads
    // failing this run. Not retried either, for `MAX_DELIVERIES`' own reason: the run ends and offers
    // them fresh once the cause stops being emitted, or the reads succeed and the causeKey changes.
    process.stderr.write(`OUTAGE: ${outaged.length} cause(s) reached the delivery cap while this tick's `
      + `own GitHub reads were refused -- ONE shared outage, not ${outaged.length} stuck rows: `
      + `${outaged.join(", ")}.\n`);
    process.exit(EXIT.ATTENTION);
  }
  // #3029: A SEAT MID-TURN IS DEFERRED, NOT UNDELIVERED. Only what has no way to arrive makes the tick exit ATTENTION, and the summary counts only that.
  const report = refusalReport(refused, (keys) => deferralAges(`${dirname(ledgerPath)}/wake-deferred`, keys, Date.now(), { ledgerPath }));
  for (const line of report.deferred) process.stderr.write(`DEFERRED ${line}\n`);
  // agent-org#1025: HOW MANY STARTS THE BUDGET PUSHED TO THE NEXT TICK, so a slow tick says why it started fewer than it was offered.
  const startsDeferred = startBudgetDeferrals(refused);
  if (startsDeferred > 0) process.stderr.write(`START BUDGET: ${startsDeferred} start(s) deferred to the next tick, the ${START_BUDGET_MS / 1000} s budget for \`herdr agent start\` being spent.\n`);
  for (const line of report.undelivered) process.stderr.write(`UNDELIVERED ${line}\n`);
  if (report.summary !== null) {
    process.stderr.write(report.summary);
    process.exit(EXIT.ATTENTION);
  }
  process.exit(EXIT.QUIET);
}

export function noteRaisedPrompt({ labels, pane, prompt, found }: { labels: Map<any, any>; pane: any; prompt: string | null; found: { session: string; pane: string; prompt: string; }[]; }): void {
  if (prompt !== null) found.push({ session: String(labels.get(pane.workspace_id)), pane: pane.pane_id, prompt });
}

/**
 * #3465: THE DEFERRAL RECORD AND THE CLOCK {@link relaneTarget} READS, or `undefined` when the record cannot be read. An unreadable record says so on stderr and
 * re-lanes nothing (`orderStallOrdersNow`'s rule): a wrong age would hand an order to an engineer that its owner was about to take.
 */
export function relaneFacts(ledgerPath: string, log: (line: string) => void = (line) => process.stderr.write(line)): { deferredSince: Map<string, number>; now: number; } | undefined {
  try {
    return { deferredSince: readDeferralHistory(`${dirname(ledgerPath)}/wake-deferred`), now: Date.now() };
  } catch (err) {
    log(`wake: re-laning UNKNOWN -- ${String((err as any)?.message ?? err).split("\n")[0].slice(0, 160)}; nothing is re-laned this tick.\n`);
    return undefined;
  }
}

/**
 * #3448: THE ONE `org-health` ORDER FOR AN ORDER THAT HAS WAITED ON A BUSY SESSION TOO LONG, built from what this tick holds, or none. Read BEFORE the
 * delivery, from the last tick's deferral record and this tick's queues, so it goes to `ceo` through the same door as every other health signal and is held
 * for the same two hours. EVERY READ IS A STATED UNKNOWN WHEN REFUSED, NEVER A CLEAR: an unreadable record or roster says so on stderr and raises nothing.
 */
export function orderStallOrdersNow({ ledgerPath, emitted, backlog, now = Date.now(), log = (line) => process.stderr.write(line), standingSeats = () => persistentRoles() }: {
        ledgerPath: string; emitted: Set<string>; backlog: ReturnType<typeof handoffBacklog>; now?: number; log?: (line: string) => void;
        standingSeats?: () => string[];
    }) {
  try {
    const deferredSince = readDeferralHistory(`${dirname(ledgerPath)}/wake-deferred`);
    const stalled = stalledOrdersOf({ deferredSince, emitted, backlog, standing: new Set(standingSeats()), now });
    return orgHealthOrders([orderStallReading({ now, stalled })]);
  } catch (err) {
    log(`org-health: ${SIGNALS.ORDER_STALLED} UNKNOWN -- ${String((err as any)?.message ?? err).split("\n")[0].slice(0, 160)}; it is not read as clear.\n`);
    return [];
  }
}

/**
 * The cause keys a restart or an interruption VOIDED in the last wake window: their re-send is a RESUME (a plain prompt, no `/clear`), because
 * the session still has the context the clear would wipe (#2470, done-when 11b). Read from the ledger, where the VOIDED line is the record.
 */
export function recentlyVoidedKeys(ledgerPath: string, since: number): Set<string> {
  const raw = readTextOrNull(ledgerPath, readFileSync) ?? "";
  const keys = new Set<string>();
  for (const line of raw.split("\n")) {
    const fields = line.trim().split("\t");
    if (fields[1] === VOIDED && Number(fields[0]) >= since) keys.add(fields[2]);
  }
  return keys;
}

/**
 * #4630: THE ROWS WHOSE LATER START MUST BE SONNET, from the record: every row with an `escalation` line. Layered over the tick's routes so that the gate's own respawn of an
 * escalated row (a restart that failed, or a worker that ended later) does not read the row's `tier:haiku` label and start Haiku again -- the label is KEPT, on purpose.
 */
export function escalatedRoutes(recordText: string, routes: ReadonlyMap<RouteKey, Routed>): Map<RouteKey, Routed> {
  const layered = new Map(routes);
  recordText.split("\n").filter(Boolean).forEach((line) => {
    try {
      const entry = JSON.parse(line);
      if (entry.kind === ESCALATION_KIND && Number.isInteger(entry.row)) {
        layered.set(entry.row, { route: "sonnet/high", via: "override", why: `escalated off Haiku (#4630): ${entry.reason ?? "a cap was reached"}`, profile: null });
      }
    } catch {
      return;
    }
  });
  return layered;
}

/** The row's title and where its claim put the branch and the worktree, or `null` when the row or its claim record cannot be read. */
export function escalatedClaim(row: number, gh: (args: string[]) => string): { title: string; branch: string; worktree: string; } | null {
  try {
    const read = rows().titleAndCommentsOf({ repo: REPO, number: row, run: gh });
    const record = claimRecordOf(read.comments);
    return record?.branch && record.worktree ? { title: read.title, branch: record.branch, worktree: record.worktree } : null;
  } catch {
    return null;
  }
}
