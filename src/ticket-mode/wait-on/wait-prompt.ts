import type { Verdict } from "./wait-verdict.types.ts";
import type { Woke } from "./index.types.ts";

/** What every wake ends with: act on it, and do not wait on the same thing again. */
const ACT = "Act on it: write the outcome the run ended on, or a new working outcome for anything you still wait on, and do not declare the same wait again.";

/** What the wake of a stuck run ends with instead (HEY-264): the run goes on, so the same wait may be declared again. */
const STUCK_ACT = "Act on the failures, or write a new working outcome: you may declare the run again to wait for the rest, or wait on one job or artifact of it instead (add \"job\" or \"artifact\" to the ciRun item). You will not be told again that this attempt is stuck.";

/**
 * The line sent to a worker whose own background work, held by its shell or Monitor, passed the bound of its wait. PURE.
 * @param deadline the bound the wait passed, as an ISO time
 */
const undeclaredPrompt = (deadline: string): string => `your wait has passed its bound (${deadline}); check it and carry on`;

/**
 * What to tell a worker the board woke, as one line: for a declared wait the verdict it was woken on (the latest reading), for an undeclared one the bound it passed. `verdict` is null for an undeclared wait, which has no
 * reading. `deadline` is the wait's, as an ISO time. PURE. A new line typed into a pane would submit the prompt early, so the text stays one line.
 * @param woke the wake the board made for the wait
 * @param verdict the latest reading of the wait's items, null for an undeclared wait
 * @param deadline the wait's bound, in ms since the epoch
 */
export const wakePrompt = (woke: Woke, verdict: Verdict | null, deadline: number): string =>
  verdict === null ? undeclaredPrompt(new Date(deadline).toISOString()) : declaredPrompt(woke, verdict, new Date(deadline).toISOString());

/**
 * The one line sent to a worker woken for a declared wait: what each item came to, from the latest reading. PURE.
 * @param woke the wake the board made for the wait, with whether the run is stuck
 * @param verdict the latest reading of the wait's items
 * @param deadline the wait's bound as an ISO time
 */
function declaredPrompt(woke: Woke, verdict: Verdict, deadline: string): string {
  const lines = verdict.lines.join("; ");
  if (verdict.outcome === "failed") return `Your wait failed: ${verdict.reason}. All of it: ${lines}. ${woke.stuck === undefined ? ACT : STUCK_ACT}`;
  if (woke.why === "late") return `Your wait passed its deadline (${deadline}) with these still pending: ${lines}. Check them, then carry on, or write a new working outcome with a new until if they are still worth waiting for.`;
  return `What you waited on has finished: ${lines}. ${ACT}`;
}
