// @ts-check
/**
 * Just before a finding is searched for, its finder's Decisions and its line of descent are read (HEY-324, `descent/`): the declined ones are dropped, and the rest are given their ticket's place.
 */
import { messageOf } from "../../pool/pool-state.ts";
import { declinedReason } from "../descent/declined.ts";
import { declineOf, placementOf } from "../descent/placement.ts";
import type { Placed, PlacementReads } from "../descent/placement.types.ts";
import { withDropped } from "../ledger.ts";
import type { PassState } from "../pass-state.ts";
import { membersOf } from "../pending.ts";
import type { PendingFinding, PendingGroup } from "../pending.types.ts";
import type { PlacedGroup, TicketGroup } from "../settle-group.types.ts";
import { holdToRetry } from "./holding.ts";

/**
 * The findings of `group` still wanted and where their ticket stands, or null when all were declined. THROWS when the tracker cannot be asked.
 * @param state the pass
 * @param group findings of one defect, the one that stands for them first
 */
export async function placed(state: PassState, group: TicketGroup): Promise<PlacedGroup | null> {
  const wanted = await withoutDeclined(state, group);
  return wanted === null ? null : { group: wanted, placement: await placementOf(readsOf(state), findingsOf(wanted).map(placedOf)) };
}

/**
 * Hold `group`, whose line of descent could not be read, to be tried again.
 * @param state the pass
 * @param group findings of one defect
 * @param error why the read failed
 */
export function holdUnplaced(state: PassState, group: TicketGroup, error: unknown): void {
  state.say(`board filing: ${group.first.id} waits: its line of descent could not be read: ${messageOf(error)}`);
  holdToRetry(state, membersOf(group), "the tracker could not be read");
}

/** The members of a `group` of findings. */
const findingsOf = (group: PendingGroup): PendingFinding[] => membersOf(group) as PendingFinding[];

/** The finding's `title`, `filing`, `runKey`, `exempt` and `released`, as placing reads them. PURE. */
const placedOf = ({ title, filing, runKey, exempt, released }: PendingFinding): Placed => ({ title, description: filing.description, runKey, exempt, released: released === true });

/** What placing reads of the pass's `state`. */
const readsOf = (state: PassState): PlacementReads => ({ descent: state.ledger.descent ?? {}, read: (key) => state.readTicket(key) });

/**
 * `group` without the findings its finder's Decisions decline, each of which is recorded as dropped with the sentence; null when none is left. THROWS when the tracker cannot be asked.
 * @param state the pass
 * @param group what is to be filed, the finding that stands for it first
 */
async function withoutDeclined(state: PassState, group: TicketGroup): Promise<TicketGroup | null> {
  const wanted: PendingFinding[] = [];
  for (const finding of findingsOf(group)) {
    const sentence = await declineOf(readsOf(state), placedOf(finding));
    if (sentence === null) wanted.push(finding);
    else drop(state, finding, declinedReason(finding.runKey, sentence));
  }
  const [first, ...others] = wanted;
  return first === undefined ? null : { ...group, first, others, released: first.released };
}

/**
 * Record `finding` as dropped, for `reason`.
 * @param state the pass
 * @param finding what a run found
 * @param reason why
 */
function drop(state: PassState, finding: PendingFinding, reason: string): void {
  const { id, title, runKey } = finding;
  state.record((ledger) => withDropped(ledger, id, { at: state.at, reason, title, runKey }));
  state.say(`board filing: dropped ${id}: ${reason}`);
}
