/**
 * The start budget of one tick: how many seconds of `agent start` calls a tick may spend before it defers the rest to the next tick.
 */

import type { CommandRunner } from "../index.types.ts";
import type { Clock } from "../../messaging/sources/watched.types.ts";
import type { TimedStart } from "./start-budget.types.ts";

/**
 * agent-org#1025: THE SPAWNS OF ONE TICK SHARE A START BUDGET. `defaultRun` waits up to 30 s on each `herdr agent start`, and a chairman row
 * ({@link isStartingFresh}) or a reviewer is not held by {@link MAX_SPAWNS_PER_TICK}, so a tick that starts three waits three timeouts in turn: the
 * 402 s tick of the row read three `agent start` calls at 30,024 to 30,031 ms, within 7 ms of `timeout: 30_000`, which is the timeout and not a start.
 *
 * A start that would BEGIN with the budget already spent is deferred to the next tick (its order is refused, which writes nothing to the ledger, so a
 * derived cause is derived again and an authored one stays queued); one that begins inside it runs to its own 30 s. So a tick waits at most this plus one
 * timeout on starts, and a start that is merely slow is never refused. SIXTY SECONDS IS A THIRD OF THE TICK'S 180 S LIMIT, not a measured optimum: the
 * ordinary start the controls in `wake-start-budget.test.ts` use is fast, and the two overruns are the only readings of a start near its timeout.
 */
export const START_BUDGET_MS = 60_000;

/** The words of a start-budget refusal, which {@link splitRefusals} reads back: one string, so the producer and the classifier cannot drift. */
export const START_BUDGET_DEFERRED = "deferred: this tick's agent starts have used their start budget";

/**
 * Is this `herdr` argument list the one call that starts an agent (`--session org agent start <name> ...`)? Every other `agent` verb is cheap.
 * @param arguments_ the `herdr` argument list
 */
const isAgentStart = (arguments_: readonly string[]): boolean => arguments_.includes("agent") && arguments_[arguments_.indexOf("agent") + 1] === "start";

/**
 * One tick's start budget ({@link START_BUDGET_MS}): `timed` is `run` with each `agent start` call's wall added up, and `hold` is why no further start may
 * begin (`null` while the budget lasts). A start counts even when it THREW -- the timeout is exactly the cost this exists for.
 * @param clock the clock the starts are timed by
 * @param budgetMs the budget the starts may spend
 */
export function startBudgetOf(clock: Clock, budgetMs: number = START_BUDGET_MS) {
  const spent = { ms: 0 };
  return {
    timed: (run: CommandRunner) => (arguments_: string[]): string =>
      isAgentStart(arguments_) ? timedStart({ run, args: arguments_, clock, spent }) : run(arguments_),
    hold: (): string | null => holdReason(spent.ms, budgetMs),
  };
}

/**
 * Runs one call, adding its wall time to the budget's `spent` even when the call throws.
 * @param call the call to time: its `run`, its `args`, the `clock` it is timed by and the `spent` time it adds to
 */
function timedStart(call: Readonly<TimedStart>): string {
  const { run, args, clock, spent } = call;
  const began = clock();
  try {
    return run(args);
  } finally {
    spent.ms += Math.max(0, clock() - began);
  }
}

function holdReason(waitedMs: number, budgetMs: number): string | null {
  if (waitedMs < budgetMs) return null;
  return `${START_BUDGET_DEFERRED} (${Math.round(waitedMs / 1000)} s of the ${budgetMs / 1000} s budget spent on agent starts): started on the next tick`;
}
