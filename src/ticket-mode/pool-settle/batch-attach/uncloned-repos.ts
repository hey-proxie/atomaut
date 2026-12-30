// @ts-check
/**
 * The repositories a batch's order names that this machine has no clone of: cloned when they are the organisation's, else refused.
 */

import { cloneRefusal, unknownRepos } from "../../plan-claims/batch-order.ts";
import type { Order } from "../../plan-claims/batch-order.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { messageOf } from "../../pool/pool-state.ts";
import { cloneOnDemand, organisationOf } from "../../pool-prepare/pool-org-repos.ts";
import { namedIn } from "../../worktree-ready/org-repos.ts";
import type { PlaceNamedRequest, Placing } from "./uncloned-repos.types.ts";

/**
 * The repositories of `order` that are no clone of this machine, cloned when they are the organisation's (`cloneOnDemand`) and so no longer unknown: the plan keeps the repository, under the key the host file holds the clone by (a repository
 * the host holds under another name, such as `main-app` for `web`, is stored under that). A repository that is not the organisation's, or that could not be cloned, is refused by `unknownRepos` and `cloneRefusal`.
 * @param context the pool the run is on
 * @param order the batch's order: each ticket with the repository its planner named
 */
export async function placeUncloned(context: PoolContext, order: Order): Promise<Placing> {
  const unknown = unknownRepos(order, Object.keys(context.settings.clones));
  const organisation = unknown.size === 0 ? null : await organisationOf(context);
  if (organisation === null || "unreadable" in organisation) return { refused: unknown, placed: new Map() };
  const refused = new Map(unknown);
  const placed = new Map<string, string>();
  for (const key of unknown.keys()) {
    const named = namedIn(order.get(key)?.repo ?? "", { live: organisation.repositories, clones: context.settings.clones, codeHost: context.codeHost });
    if (named !== null) await placeNamed(context, { key, named, refused, placed });
  }
  return { refused, placed };
}

async function placeNamed(context: PoolContext, { key, named, refused, placed }: PlaceNamedRequest): Promise<void> {
  try {
    refused.delete(key);
    placed.set(key, await cloneOnDemand(context, named));
  } catch (error) {
    refused.set(key, cloneRefusal(key, named.fullName, messageOf(error).split("\n", 1)[0]));
  }
}
