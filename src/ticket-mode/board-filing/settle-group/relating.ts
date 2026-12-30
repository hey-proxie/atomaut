// @ts-check
/**
 * Relating a run's ticket to the one that covers its finding.
 */
import { levelLine } from "../../../lib/text/level-line.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import { isTicketArchived } from "../../missing-tickets/archived.ts";
import { messageOf } from "../../pool/pool-state.ts";
import { withFiled } from "../ledger.ts";
import type { PassState } from "../pass-state.ts";
import type { PendingFinding } from "../pending.types.ts";
import type { Linking, Refusal, RelatedFinding, TicketPair } from "../settle-group.types.ts";
import { holdToRetry } from "./holding.ts";

/**
 * Relate the run of `finding` to the ticket `to` and record the finding under it, or hold it to be tried again when the tracker refuses.
 * @param state the pass
 * @param finding what a run found and an existing ticket says
 * @param to the ticket that covers it
 */
export async function relateOrRetry(state: PassState, finding: PendingFinding, to: string): Promise<void> {
  if (!(await isRelated(state, finding, to))) holdToRetry(state, [finding], `it could not be related to ${to}`);
}

/**
 * Relate the run's ticket of `finding` to `to`, and record `to` as the finding's ticket, so nothing is filed for it. A relation the tracker refuses is said and tried again later, but one for an archived ticket is taken as made (HEY-465): answers whether there is nothing left to try.
 * @param state the pass
 * @param finding the finding's id, and its run's ticket key
 * @param to the ticket that covers the finding
 */
export async function isRelated(state: PassState, finding: RelatedFinding, to: string): Promise<boolean> {
  const related = await isLinkedTo(state, finding.runKey, to);
  if (related) state.record((ledger) => withFiled(ledger, finding.id, { key: to, now: state.at, counted: false }));
  else state.hush(finding.id);
  return related;
}

/**
 * Whether `from` is now related to `to`. A tracker that cannot relate tickets is said, and counts as related, so a finding is not looked at again for it.
 * @param state the pass
 * @param from the ticket the relation is made on
 * @param to the other ticket
 */
export async function isLinkedTo(state: PassState, from: string, to: string): Promise<boolean> {
  const { source } = state.ctx;
  if (hasFeatures(source, "link")) return isLinkedOrSaid(state, source, { from, to });
  state.say(`board filing: this tracker cannot relate tickets, so ${from} is not related to ${to}`);
  return true;
}

/**
 * Relate the two tickets of `pair` on a tracker that can, answering whether it was done. A refusal is said. One for an archived ticket counts as done (HEY-465): no later try can make the link, so it is said once, as info.
 * @param state the pass
 * @param source the pass's tracker, which can relate tickets
 * @param pair the tickets
 * @param pair.from the ticket the relation is made on
 * @param pair.to the other ticket
 */
async function isLinkedOrSaid(state: PassState, source: Linking, { from, to }: TicketPair): Promise<boolean> {
  try {
    await source.link(from, to, "related");
    return true;
  } catch (error) {
    return isRefusalOfNoUse(state, { from, to, error });
  }
}

/**
 * Say why the tracker refused to relate the two tickets of `refusal`, and answer whether trying again is of no use.
 * @param state the pass
 * @param refusal the tickets, and what the tracker threw
 * @param refusal.from the ticket the relation is made on
 * @param refusal.to the other ticket
 * @param refusal.error what the tracker threw
 */
function isRefusalOfNoUse(state: PassState, { from, to, error }: Refusal): boolean {
  const isArchived = isTicketArchived(error);
  state.say(isArchived
    ? levelLine(`board filing: ${from} is not related to ${to}: one of them is archived, so the tracker takes no link`, "info")
    : levelLine(`board filing: ${from} could not be related to ${to}: ${messageOf(error)}`, "error"));
  return isArchived;
}
