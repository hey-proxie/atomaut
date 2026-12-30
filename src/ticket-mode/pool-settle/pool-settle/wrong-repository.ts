// @ts-check
/**
 * A run ended `wrong-repo`: moved to the organisation's repository it names and queued again, or handed to a person (A11-355).
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { isSameRun, runPlace } from "../../pool/pool-state.ts";
import { cloneOrNull, isMovable, wrongRepositoryTarget } from "../../pool-prepare/pool-org-repos.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { unmovedOutcome } from "../../worktree-ready/clone-organisation.ts";
import { end, finishRun, settleFailed, whileHolding } from "../run-end.ts";
import { settleInBackground } from "./background.ts";
import type { WrongRepositoryOutcome } from "./wrong-repository.types.ts";

/**
 * A run ended `wrong-repo` (A11-355). When it names a repository of the organisation, the board clones it if this machine has no clone and `tickets.cloneOrganisation` allows it, moves the run there and queues it again, with no person asked; any other `wrong-repo` ends as it
 * always did, handed to a person, in the same pass. Whatever goes wrong while the repository is cloned, the worker's own outcome is what the run ends on: it is never lost to a failure here. The run is held in `attaching` meanwhile, so a
 * tick that sees the same outcome file does not decide twice.
 * A run stopped or started again meanwhile is left as it is, since the person's last word stands.
 * @param context the pool the run is on
 * @param entry the run that ended `wrong-repo`
 * @param outcome the worker's `wrong-repo` outcome, with the repository it names
 */
export function settleWrongRepository(context: PoolContext, entry: Entry, outcome: WrongRepositoryOutcome): void {
  if (context.attaching.has(runPlace(context, entry).name)) return;
  if (!isMovable(context, entry)) return end(context, entry, outcome);
  settleInBackground(context, whileHolding(context, entry, () => moveToRepository(context, entry, outcome)), settleFailed(entry));
}

async function moveToRepository(context: PoolContext, entry: Entry, outcome: WrongRepositoryOutcome): Promise<void> {
  const target = await wrongRepositoryTarget(context, entry, outcome.where);
  if (!isSameRun(context, entry)) return;
  if (target === null) return end(context, entry, outcome);
  const repository = await cloneOrNull(context, target);
  if (!isSameRun(context, entry)) return;
  if (repository === null) end(context, entry, unmovedOutcome(context, target, outcome));
  else finishRun(context, entry, { outcome, movedTo: repository });
}
