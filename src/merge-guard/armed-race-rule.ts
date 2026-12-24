#!/usr/bin/env node
// @ts-check
import { REPO } from "../project/project-identity.ts";
import { checkReasons } from "./checks-rule.ts";
import { delegates } from "../plugins/rows.ts";
import { lookup, lookupRequiredContexts, lookupCheckRuns } from "./lookups.ts";

const reads = delegates("openPullsOfBranch", "behindByOf");

/**
 * #1408: `run`, `requiredContexts` and `checkRuns` are the real lookups unless a caller injects them -- the test does, so
 * a local suite never asks GitHub, and an ARMED PR's path is driven rather than assumed. The defaults are exercised only
 * by `merge-guard.ts`'s own call, through the real pre-push hook; if that wiring broke, the hook's armed-PR refusal
 * (or its absence) is where it would show.
 * Null on any failure, which the caller must read as allow, never refuse. Green is read the way `merge-guard.ts` reads it, from the required contexts and the check runs, never from `statusCheckRollup`, which aggregates them differently. The behind-by count is read only when green, from the ancestry fact, never `mergeStateStatus`.
 *
 * @param branchName the string
 * @param [deps]
 * @param deps.run #1408: `run`, `requiredContexts` and `checkRuns` are the real lookups unless a caller injects them -- the test does, so a local suite never asks GitHub, and an ARMED PR's path is driven rather than assumed.
 * @param deps.requiredContexts #1408: `run`, `requiredContexts` and `checkRuns` are the real lookups unless a caller injects them -- the test does, so a local suite never asks GitHub, and an ARMED PR's path is driven rather than assumed.
 * @param deps.checkRuns #1408: `run`, `requiredContexts` and `checkRuns` are the real lookups unless a caller injects them -- the test does, so a local suite never asks GitHub, and an ARMED PR's path is driven rather than assumed.
 */
export function lookupArmedPrStatus(branchName: string,
  { run, requiredContexts = lookupRequiredContexts, checkRuns = lookupCheckRuns }: { run?: (args: string[]) => string; requiredContexts?: typeof lookupRequiredContexts; checkRuns?: typeof lookupCheckRuns; } = {}): { number: number | null; armed: boolean; green: boolean | null; behindBy: number | null; reviewDecision?: string | null; } | null {
  return lookup(() => armedPrStatusOf(branchName, { run, requiredContexts, checkRuns }));
}

type ArmedPrReaders = { run?: (args: string[]) => string; requiredContexts: typeof lookupRequiredContexts; checkRuns: typeof lookupCheckRuns; };

function armedPrStatusOf(branchName: string, readers: ArmedPrReaders) {
  const prs = reads.openPullsOfBranch({ repo: REPO, branch: branchName, run: readers.run });
  if (prs.length === 0) return { number: null, armed: false, green: false, behindBy: null };
  const pr = prs[0];
  if (!pr.armed) return { number: pr.number, armed: false, green: false, behindBy: null };
  return armedPrReading(pr, readers);
}

function armedPrReading(pr: ReturnType<typeof reads.openPullsOfBranch>[number], { run, requiredContexts, checkRuns }: ArmedPrReaders) {
  const required = requiredContexts();
  const runs = checkRuns(pr.headRefOid);
  if (required === null || runs === null) return { number: pr.number, armed: true, green: null, behindBy: null };
  const green = checkReasons({ headRefOid: pr.headRefOid }, required, runs).length === 0;
  const behindBy = green ? lookup(() => reads.behindByOf({ repo: REPO, head: pr.headRefOid, run })) : null;
  return { number: pr.number, armed: true, green, behindBy, reviewDecision: pr.reviewDecision };
}

/**
 * Should THIS push be refused because it would race a merge that could complete underneath it? Armed,
 * already-green AND up-to-date with `main` refuses -- everything else is the sanctioned route and must
 * stay silent: no PR yet (the first push is how one gets opened), a PR whose gate is FAILURE or still
 * PENDING (pushing before green is normal), `green: null` (armed, but could not confirm green), armed +
 * green + BEHIND (#442, below), and top-level `null` (could not ask at all).
 *
 * #442: ARMED + GREEN + BEHIND ALLOWS, and this is the one case that changed. Strict branch protection
 * (restored 02:15Z) blocks a merge from completing while the head is behind `main`'s tip -- so a merge
 * this push could race CANNOT FIRE, and the premise this rule was built on (a push might lose a race to a
 * merge that lands underneath it) is simply false here. Refusing anyway froze every PR that went green and
 * then fell behind -- which under strict protection is the NORMAL state, since every merge to `main` puts
 * every other open PR behind again -- with the sync that would un-freeze it refused by the very rule whose
 * premise had moved. `behindBy === 0` is the up-to-date case (#386's real one, unchanged); anything else --
 * a positive count, or `null` because it could not be determined -- does not race.
 *
 * FAILS OPEN, DELIBERATELY, and this is the opposite of `merge-guard.ts`'s own "could not ask is not
 * clean" rule elsewhere: that rule protects a VERDICT about evidence; this protects a developer's ability
 * to push at all. A convenience guard against a race is not a correctness gate, and a hook that blocks
 * work when the network is down or `gh` is unauthenticated gets deleted within a day (CLAUDE.md already
 * records `A11Y_SKIP_VERIFY=1` reached for six times in one evening for exactly that reason).
 *
 * #5526: the review decision is part of the same race. A PR whose decision is CHANGES_REQUESTED or REVIEW_REQUIRED cannot
 * merge while `main` requires an approval, so the push is the fix a reviewer asked for and it ALLOWS -- even armed, green
 * and up to date. Only APPROVED, the decision a merge completes on, keeps refusing. An empty decision allows too: the row
 * names APPROVED alone, and whether an empty decision (no review required) should refuse is a question for
 * product-manager, not this change. An absent decision allows, as every unknown does here.
 *
 * Pushing to a branch whose PR is armed and green races a merge that can complete before the push lands, and a commit that lands after such a merge is stranded where nothing finds it.
 *
 * @param status the branch's armed PR reading, or null when none was found
 */
export function racesAnArmedMerge(status: { armed: boolean; green: boolean | null; behindBy?: number | null; reviewDecision?: string | null; } | null): boolean {
  if (!status) return false;
  if (!(status.armed && status.green === true)) return false;
  if (status.behindBy !== 0) return false;
  return status.reviewDecision === "APPROVED";
}
