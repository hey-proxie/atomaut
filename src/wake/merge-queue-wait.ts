import { SESSION_PREFIX } from "../project-vocabulary.ts";
import { codeRepositoryOf, guardedGh } from "./exit-and-limits.ts";
import { escalateOneLine, primaryBoard } from "./merge-queue-wait-m2.ts";
import type { Asker, Board, SpareWorktree } from "./merge-queue-wait-m2.ts";
export { REASK_AFTER_MS, refusalReport, splitRefusals, startBudgetDeferrals } from "./merge-queue-wait-m2.ts";
export type { Asker, SpareWorktree } from "./merge-queue-wait-m2.ts";
export { CLAIM_ORDERS_FILE, ESCALATION_LABEL, HOST_LOAD_ENV, MERGE_QUEUE_WAIT_LIMIT_MS, SPARE_CLAIM_BOUND_MS, claimOrdersIn, claimOrdersPath, clearBeforeOrder, deferralAges, instanceCounts, isSpareRole, readDeferralHistory, readHostLoad, readLedgerDeliveries, readTextOrNull, rowComments, sessionStateOf, spareDecision, spareInstances, spareRoles, stalledOrdersOf, stuckRowOf, stuckSubjectOf } from "./merge-queue-wait-m1.ts";
export { orderClockIn } from "../ticket-mode/seat-prompt/order-clock.ts";

/**
 * Label every stuck cause's row `answer:ceo`, ONCE PER RUN, and say which could not be.
 *
 * A key addressed TO `ceo` is escalated to `ceo` all the same: if its `answer-owed` order is itself the stuck one, the
 * row already carries the label, the add is a no-op, and the memory below is what ends it.
 *
 * ONCE PER RUN, BECAUSE REMOVING THE LABEL IS AN ANSWER (#2462). Whoever removes `answer:ceo` has read the
 * escalation; the key is still at the cap and still emitted, so without a memory of having escalated it the next
 * tick labelled the row again 28 s later. `escalated` is that memory (`escalatedKeys`) and `record` writes it. The
 * count question, answered: removal LEAVES THE KEY CAPPED AND SILENT until the causeKey changes or the cause stops
 * being emitted (`RESET`), rather than resetting the count. A reset would offer the same unchanged cause to the
 * sessions that already failed to act on it six times, for two more hours, on the strength of an answer that named
 * no change; the person who wants it offered again ends the run by hand with a `RESET` line.
 *
 * FAILS OPEN AND LOUD: a `gh` refusal is reported, never swallowed, and NOT recorded -- so the next tick tries again.
 * The alternative -- a breaker whose alarm silently fails -- is the exact shape being fixed.
 *
 *
 *
 * NOT WHEN THE SESSION CANNOT ANSWER (#2256). A cause's key opens with the session it was addressed to, and one whose
 * session is out of allowance NOW is not a stuck row: `unavailable` says so, the line goes to the tick log INSTEAD of
 * to the row, and nothing is recorded, so the same key escalates the tick after the session is back if it is still at
 * the cap. `engineers` is a pool, not a session, and is not asked.
 *
 * THE LABEL CARRIES ITS QUESTION (#3874). `answer:ceo` set by the tick's own account with nothing written was read as the worker's question,
 * answered by a guess, and the worker read the guess as an answer to a question it never asked (#3289, 63 minutes). So when `ask` is given the
 * comment that says what is asked is written FIRST and the label second, one call site: a comment that fails is a `COULD NOT ESCALATE` with no
 * label and no record, and the next tick tries again. `ask` is `null` only for a caller that opts out; `escalationMemory` always supplies it.
 *
 * AND A CLEARED CAUSE IS ASKED AGAIN, ONCE ({@link reaskCleared}): an `ALREADY ESCALATED` key whose label was removed an hour ago and is still true.
 * A FILED row has no number here: its answer closes it ({@link closeAnsweredRow}, #622) and the closed row is what {@link reaskFiledRow} reads (#656).
 */
export function escalateStuck(stuck: string[], run: (args: string[]) => string = guardedGh, log: (line: string) => void = (line) => process.stderr.write(line),
  { escalated = new Set(), record = () => {}, unavailable = () => null, repoOf = codeRepositoryOf, ask = null, boardOf = primaryBoard }: {
      escalated?: Set<string>; record?: (key: string) => void; unavailable?: (label: string) => string | null; repoOf?: (repoKey: string) => string | null;
      ask?: Asker | null; boardOf?: () => Board | null;
  } = {}) {
  const labelled = [];
  for (const line of stuck ?? []) labelled.push(...escalateOneLine(line, { run, log, escalated, record, unavailable, repoOf, ask, boardOf }));
  return labelled;
}

/**
 * Was this cycle CLEAN -- the one fact #1950's "20 consecutive clean spawn-and-teardown cycles" counts.
 *
 * PURE, and stricter than "it ended": every row the instance held is CLOSED (a row released or abandoned is a
 * cycle that left work behind), no open row still carries its `session:` label, and every worktree it made is
 * clean and merged, i.e. `worktrees:prune` may take it. Anything the reads could not establish is NOT clean --
 * a counter that rounds "could not tell" up to "clean" reaches 20 by not looking.
 *
 * NO WORKTREE FOUND IS CLEAN: nothing was left. It is the caller's job to look under the row's own name.
 */
export function cycleVerdict({ role, rows, held, worktrees }: { role: string; rows: { number: number; state: string; }[]; held: number[]; worktrees: SpareWorktree[]; }): { clean: boolean; why: string; } {
  const problems: string[] = [];
  // #2407: ONE INSTANCE, ONE ROW. An instance that ended holding more than one is a failed cycle, so a leak is a line
  // that resets the run (and lifts the drain) instead of a count that quietly carries on.
  if (rows.length > 1) problems.push(`held ${rows.length} rows (${rows.map((r) => `#${r.number}`).join(", ")}): one instance, one row (#2407)`);
  for (const row of rows) {
    if (row.state !== "CLOSED") problems.push(`#${row.number} is ${row.state.toLowerCase()}, not closed`);
  }
  if (held.length > 0) problems.push(`${SESSION_PREFIX}${role} still labels ${held.map((n) => `#${n}`).join(", ")}`);
  for (const tree of worktrees) {
    if (tree.clean === "unknown" || tree.merge === "unknown") problems.push(`${tree.path} could not be read`);
    else if (tree.clean === false) problems.push(`${tree.path} has uncommitted changes`);
    else if (tree.merge !== "merged") problems.push(`${tree.path} is not merged into origin/main`);
  }
  if (problems.length > 0) return { clean: false, why: problems.join("; ") };
  const rowsSaid = rows.map((r) => `#${r.number}`).join(", ") || "no row";
  return { clean: true,
    why: `${rowsSaid} closed; no open row carries session:${role}; ${worktrees.length > 0
      ? "worktree clean and merged" : "no worktree left"}` };
}

