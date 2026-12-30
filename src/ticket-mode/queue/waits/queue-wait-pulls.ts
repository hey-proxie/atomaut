// @ts-check
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { KeptReviewWait } from "../../pool/waiting/pool-wait-pulls.types.ts";
import type { FedTrouble } from "../../wait-on/index.types.ts";
import { type PullRequest, type Queue, replace } from "../queue-entries-and-outcomes.ts";

/** Add the pull requests a running run opened (A11-358, `Entry.opened`) to those it has: an address it has already is kept as it is, and nothing is written when there is nothing new. PURE.
 * @param queue the queue to change
 * @param key the ticket key of the run
 * @param pulls the pull requests the run opened
 */
export function recordOpened(queue: Queue, key: string, pulls: readonly PullRequest[]): Queue {
  return replace(queue, key, (entry) => {
    const fresh = pulls.filter(({ url }) => (entry.opened ?? []).every((held) => held.url !== url));
    return fresh.length === 0 ? entry : { ...entry, opened: [...(entry.opened ?? []), ...fresh] };
  });
}

/** Record what the board told the worker of a running run's pull requests (`WorkingNote.fed`), or drop the record when it is empty. A run with no `working` note keeps none. PURE.
 * @param queue the queue to change
 * @param key the ticket key of the run
 * @param fed what the board told the worker of each pull request
 */
export function recordFed(queue: Queue, key: string, fed: Readonly<Record<string, FedTrouble>>): Queue {
  return replace(queue, key, (entry) => {
    if (entry.working === undefined) return entry;
    const rest = withoutKeys(entry.working, "fed");
    return { ...entry, working: Object.keys(fed).length === 0 ? rest : { ...rest, fed } };
  });
}

/** Keep the count of the waits a run declared over one pull request's standing review (`Entry.reviewWaits`). It is on the entry, not the `working` note, so a fresh agent does not start it over. PURE.
 * @param queue the queue to change
 * @param key the ticket key of the run
 * @param kept the pull request and its count
 * @param kept.url the pull request
 * @param kept.wait the count
 */
export function recordReviewWait(queue: Queue, key: string, { url, wait }: KeptReviewWait): Queue {
  return replace(queue, key, (entry) => ({ ...entry, reviewWaits: { ...entry.reviewWaits, [url]: wait } }));
}
