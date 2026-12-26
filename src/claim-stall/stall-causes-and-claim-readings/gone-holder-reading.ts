/** The reading of a claim whose holder's session is gone from herdr's own listing: vacating, then released, and held for product-manager when it has an open pull request. */

import { listingIsComplete } from "../../agents/herdr-agents.ts";
import { GONE_CONFIRM_MS } from "./stall-constants.ts";
import type { ClaimFacts, Reading, ReadingContext } from "./claim-types.types.ts";
import type { AgentStatusFields, GoneContext } from "./gone-holder-reading.types.ts";

/**
 * (#3048) A claim whose holder is GONE, on a row with an OPEN pull request of its own: {@link goneReading}'s reading (a `vacating` one, or the
 * `gone` release once {@link GONE_CONFIRM_MS} has passed) with the open PRs NAMED on the release, or `null` for a holder that is still there.
 *
 * WHAT BECOMES OF THE ROW IS RULED, NOT ASSUMED (`product-manager`, 2026-10-02): it is HELD FOR `product-manager` and NOT returned to the pool.
 * The claim labels come off and the PR and the kept worktree stay, but `ready` is not restored and `answer:product-manager` is set (the
 * release order's `answer`, which `decline` turns into that label), so `product-manager` reads the PR and rules: adopt it (a fresh `worker-<row>`
 * onto the existing branch) or close it and re-promote. A fresh claimant from the pool would build the row from its brief BESIDE a PR that
 * already carries the work: the ownerless-duplicate shape #2031 holds for a branch with no PR, where B4's file-overlap refusal would be an
 * incidental brake and not the design. A MERGED pull request is not this reading's (it keeps `pr-owned`, so `mergedReading` is not pre-empted).
 * `gh pr list` always returns the number, though `IdlePr` marks it optional. Repository keys are added only when a pull request is in another repository, so a home-only release keeps its shape.
 * @param facts what the claim record, the row and the holder's pull requests say
 * @param context the reading's context: the clock, the nudge and the herdr listing
 */
export function goneWithOpenPrReading(facts: ClaimFacts, context: ReadingContext): Reading | null {
  if (facts.mergedPr !== null) return null;
  const gone = goneReading(facts, context);
  if (gone === null || gone.kind !== "release") return gone;
  const own = facts.ownPrs ?? [];
  return { ...gone, openPrs: (own.map((pr) => pr.number) as number[]), ...(own.some((pr) => pr.repoKey) ? { openPrRepoKeys: own.map((pr) => pr.repoKey || undefined) } : {}) };
}

/**
 * (#2747) A claim whose SESSION no longer exists in herdr's own listing -- not merely quiet, GONE: nobody is coming
 * back to finish it, nudged or not (#2623: workspace closed by hand, row left `session:worker-2623` with nothing
 * behind it, and nothing but the multi-hour stall clock would ever have caught it).
 *
 * `null` when nothing is learned this tick: herdr could not be asked (`context.agents` is `null`, NEVER read as gone from
 * silence), the session IS listed (definitive -- presence is positive evidence even in a listing that is otherwise
 * partial), or the listing is partial and nothing was seen before either (nothing to hold onto or advance).
 *
 * `vacating` is the interim, unreported state: first found absent from a COMPLETE listing, or still absent from one
 * on a later tick, but not yet {@link GONE_CONFIRM_MS} since the FIRST such tick. `context.goneSince` carries that first
 * tick forward (`nextStallState` writes it down, the same file the nudge memory lives in); a listing that is only
 * PARTIAL neither starts this clock nor resets it -- {@link listingIsComplete}'s own doc says why one complete
 * listing already needs a second to confirm a death, and this needs a wall-clock window of them for the same reason:
 * a session seen even once in the meantime is not gone, and any tick it is seen resets the whole thing (`claimReading`
 * never calls this when the session IS listed, so there is no reading here to carry a stale `since` forward).
 *
 * A holder whose workspace is listed but holds NO AGENT is read as absent too (#2863): herdr reports `unknown` for a pane
 * where no agent is detected, which is what a crashed claude leaves behind (`worker-2845`'s Bun segfault), and the label
 * survives it. Reading the label as presence offered the nudge every tick for hours to a session that could not receive
 * it, when this clock exists to release such a claim after ten minutes (#2534 closed the same defect for reviewers).
 * A holder listed WITH an agent is presence again, and resets the clock like any reappearance.
 *
 * @param facts what the claim record says about the holder's session
 * @param context the reading's context
 * @param context.now the tick's time
 * @param context.agents the herdr listing's agents, or null when it could not be read
 * @param context.goneSince the first tick the holder was seen gone, or null
 */
export function goneReading(facts: ClaimFacts, context: GoneContext): Reading | null {
  const agents = context.agents ?? null;
  if ((agents === null) || agents.some((a) => a.label === facts.session && !hasNoAgent(a))) return null;
  const goneSince = context.goneSince ?? null;
  if (!listingIsComplete(agents)) return goneSince === null ? null : { kind: "vacating", since: goneSince };
  const since = goneSince ?? context.now;
  if (context.now - since >= GONE_CONFIRM_MS) {
    return { kind: "release", why: "gone", lastMoveAt: null, idleMs: null, nudgedAt: null, since };
  }
  return { kind: "vacating", since };
}

/**
 * herdr's word for a workspace with no agent detected in it (#2534, `wake.ts`'s `hasNoAgent`, which this leaf cannot import).
 * @param agent the listed agent
 * @param agent.status the status herdr reports for it
 */
function hasNoAgent(agent: AgentStatusFields) {
  return agent.status === "unknown";
}
