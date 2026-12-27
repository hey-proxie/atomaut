/**
 * The one rerun of failed jobs (`rerunFailedChecks`) that will not cancel a sibling (A11-403): `POST /api/pulls/rerun`, which `rerun_checks` calls, and the board's own rerun of a job no runner took (HEY-394) both make it here.
 * A rerun joins the workflow's concurrency group and cancels a run of it that is still running, so nothing is rerun while the host says one is going at the head, or cannot say. A host without `runsInProgress` is read as one that
 * cannot tell, as the board's own reruns read it, and is not asked.
 */
import { firstLine } from "../decisions/decision-route.ts";
import { factOf, isUnreadable } from "../../lib/unreadable.ts";
import type { Unreadable } from "../../lib/unreadable.types.ts";
import type { GoingWhy, RerunAsk, RerunClaim, RerunCodeHost, RerunOutcome } from "./rerun-failed.types.ts";

/**
 * Rerun the failed jobs of `ask` through `codeHost`. `canClaim` is called once nothing is going, just before the host is asked: what a caller must have on record first goes there, and false asks nothing.
 */
export async function rerunFailed(codeHost: RerunCodeHost, ask: RerunAsk, canClaim: RerunClaim = () => true): Promise<RerunOutcome> {
  const going = await goingAt(codeHost, ask);
  if (going !== null) return { kind: "going", why: going };
  if (!canClaim()) return { kind: "withdrawn" };
  const refused = await rerunAddresses(codeHost, ask.addresses);
  return refused === null ? { kind: "rerun" } : { kind: "refused", why: refused };
}

/** The sentence that says why a rerun of `ask` through `codeHost` would cancel a sibling or cannot be ruled out, given the pull request's name; null when the host says none is going or has no read for it. */
async function goingAt(codeHost: RerunCodeHost, ask: RerunAsk): Promise<GoingWhy | null> {
  const answer = await runsGoingAt(codeHost, ask);
  if (answer === undefined) return null;
  if (isUnreadable(answer)) return (pull) => `the code host could not say whether a run of the failing checks' workflow is still going at ${pull}'s head, and a rerun would cancel it`;
  return answer ? (pull) => `a run of the failing checks' workflow is still going at ${pull}'s head, and a rerun would cancel it` : null;
}

/** What a rerun cannot be ruled out by: whether a run of the failing checks' workflow is still going at the head. */
const RUNS_UNREAD = "whether a run of the failing checks' workflow is still going at the head";

/** Whether `codeHost` says a run behind `ask`'s addresses is still going at its head: undefined when the host has no such read, an Unreadable when it cannot say or throws. */
async function runsGoingAt(codeHost: RerunCodeHost, ask: RerunAsk): Promise<boolean | Unreadable | undefined> {
  try {
    return factOf(await codeHost.runsInProgress?.(ask.addresses, ask.head), RUNS_UNREAD);
  } catch {
    return { unreadable: RUNS_UNREAD };
  }
}

/** Why `codeHost` would not rerun the runs behind `addresses` (its own first line), or null once they are rerun. A throw is a refusal with its first line. */
async function rerunAddresses(codeHost: RerunCodeHost, addresses: readonly string[]): Promise<string | null> {
  try {
    return await codeHost.rerunFailedChecks(addresses);
  } catch (error) {
    return firstLine(error);
  }
}
