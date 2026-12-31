// @ts-check
/** With reviews required and the reviewer off, lists the open pull requests so that each shows it is waiting. */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import { reviewedRepositoriesOf, warmOrigins } from "../../reviewer-port/reviewer-port/clone-repositories.ts";
import type { OffPulls } from "./off-listing.types.ts";
import { noteOpenPulls } from "./open-pulls-note.ts";

/** The key under which a sweep remembers it said the open pull requests cannot be listed (it shares `refusedHeads`, whose keys are `url@head`, so it can name no head). */
const UNLISTABLE = "unlistable";

/**
 * WITH REVIEWS REQUIRED AND THE REVIEWER OFF (A11-161), the sweep still lists the open pull requests of the repositories the org holds, through the code host, so each shows "waiting on the
 * reviewer (off)": it reads no review and starts nothing. It lists only what the gate names (`reviewedRepositoriesOf`): where the gate does not load (the reason a reviewer may be off) it says so
 * once, and the runs' own pull requests still show the line from the queue (`pullReviewsOf`). Does nothing when reviews are not required: nothing extra is shown anywhere. A gate that does not load is said once, since it does not load the next time either. A repository that could not be listed keeps what it showed until the next sweep reads it.
 * @param context the pool
 */
export async function listWhileOff(context: PoolContext): Promise<void> {
  const { offPulls } = context;
  if (context.reviewerState !== "off-required") return;
  const repositories = await reviewedRepositoriesOrSay(context);
  if (repositories === null) return;
  const { listed, unlisted } = await listOffPulls(context, repositories);
  if (!unlisted) offPulls.clear();
  for (const url of listed) offPulls.add(url);
}

/**
 * The repositories the gate names, or null when they cannot be read: that is said once, and asked again on the next sweep.
 * @param context the pool
 */
async function reviewedRepositoriesOrSay(context: PoolContext): Promise<string[] | null> {
  const { settings } = context;
  try {
    return reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, context.deps.originRun));
  } catch (error) {
    sayUnlistable(context, error);
    return null;
  }
}

function sayUnlistable(context: PoolContext, error: unknown): void {
  if (!context.refusedHeads.has(UNLISTABLE)) log(`reviews are required and the reviewer is off, and the open pull requests cannot be listed for the board: ${messageOf(error).split("\n", 1)[0]}`);
  context.refusedHeads.add(UNLISTABLE);
}

async function listOffPulls(context: PoolContext, repositories: readonly string[]): Promise<Readonly<OffPulls>> {
  const listed = new Set<string>();
  let isUnlisted = false;
  for (const repository of repositories) {
    if (await addOffPullsOf(context, repository, listed)) isUnlisted = true;
  }
  return { listed, unlisted: isUnlisted };
}

async function addOffPullsOf(context: PoolContext, repository: string, listed: Set<string>): Promise<boolean> {
  const urls = await context.codeHost.openPullUrlsOf(repository);
  noteOpenPulls(context, repository, { isListed: urls !== null, notDone: "the board looks again on the next sweep" });
  if (urls === null) return true;
  for (const url of urls) listed.add(url);
  return false;
}
