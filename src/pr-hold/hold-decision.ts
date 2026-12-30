/**
 * What taking a hold does, given who already holds the pull request. Pure.
 */

import { EXIT } from "./command-line.ts";
import type { HoldDecision, HoldDecisionGiven } from "./hold-decision.types.ts";

/**
 * PURE: what should taking a hold do, given who already holds it?
 *
 * Separated from the `gh` calls so every outcome is testable without a network — including the two that
 * cannot be produced on demand against a live API (a failed lookup, and a PR held by a third party).
 *
 * `displaces` IS THE WHOLE FIX FOR #268's FIRST REAL USE. `--steal` printed "STEALING from X" and then
 * only ADDED its own label, leaving both holders on the PR — so the thief was simultaneously a holder and
 * refused by `merge-guard`, and the refusal named somebody who no longer thought they held it. That is
 * this command's own argument turned on itself: `--steal` exists because `--add-label` is idempotent and
 * so says nothing about what happened, and the fix said nothing about what happened either.
 *
 * Found by `dispatcher` running it against the real PR within a minute of it being pushed, which no unit
 * test here could have done — these exercise the decision, and the defect was in the WRITE.
 *
 * @param given the hold's inputs
 * @param given.holders the sessions that already hold it
 * @param given.session the session taking the hold
 * @param given.steal whether `--steal` was passed
 */
export function holdDecision({ holders, session, steal }: HoldDecisionGiven): HoldDecision {
  const others = holders.filter((held) => held !== session);
  if (others.length === 0) {
    return holders.includes(session) ? ownHoldDecision(session) : unheldDecision();
  }
  if (!steal) {
    return refusedDecision(others);
  }
  return { act: true, code: EXIT.DONE, displaces: others,
    message: `STEALING from ${others.join(", ")} — say why to them` };
}

function ownHoldDecision(session: string): HoldDecision {
  return { act: false, code: EXIT.DONE, displaces: [], message: `you (${session}) already hold it — nothing to do` };
}

function unheldDecision(): HoldDecision {
  return { act: true, code: EXIT.DONE, displaces: [], message: "it was unheld" };
}

function refusedDecision(others: string[]): HoldDecision {
  return { act: false, code: EXIT.REFUSED, displaces: [],
    message: `REFUSING: ${others.join(", ")} holds it. Ask them `
    + "to release it, or pass --steal, which says so in the output rather than doing it quietly" };
}
