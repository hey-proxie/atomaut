/** The reading of one claim, or why it is left alone: the clock, the idle-claimant overlay, the answers to a nudge, the wait a holder declared, and the release of a claim that names no git object. */

import { brokenChecks } from "../../pulls/red-pr.ts";
import type { WithRedChecks } from "./claim-reading.types.ts";

/**
 * (agent-org#743) A HOLDER'S OWN PULL REQUESTS, each with `failingChecks`: the names `red-pr.ts`'s `brokenChecks` finds on its rollup (the newest run of each name, a
 * `hold:`'s own two jobs left out). `idleClaimantReading`, `idleLimitMs` and `redOwnPrs` read that field and nothing of the rollup.
 * @param prs @returns {any[]}
 */
export function withRedChecks<T extends object>(prs: T[] | undefined = []): WithRedChecks<T> {
  return prs.map((pr) => ({ ...pr, failingChecks: [...new Set(brokenChecks(pr as never).map((check) => check.name))] }));
}

/**
 * The declared waits a holder CANNOT FINISH THROUGH (#4637, class `row-not-finishable`): a future reading or date (`not-before`), another actor's act
 * (`answer:<other session>`, `needs:chairman`) and another row's result (a `Waiting-for:` on a row). `fleet-hold` is NOT one: it says the holder's own captures
 * own the workers, so it is the holder's wait to keep. `answer:<the holder>` never reaches here (`declaredWaitOf` drops it: the row is waiting on the holder).
 */
export const WAIT_RELEASE_KINDS: readonly string[] = Object.freeze(["not-before", "answer", "chairman", "blocked-by"]);
