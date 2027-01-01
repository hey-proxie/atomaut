// @ts-check
/**
 * The workers' findings of one pass that are bound for other boards (HEY-420), sent once every run is read. Findings for one repository are grouped as this board's own are (`pending.ts`), so one defect that several workers worded
 * differently is sent once, and the outcome of that send (`moved.ts`) is each member's.
 */
import { present } from "../../../lib/present.ts";
import { didTake, releasingAfter } from "../into-ticket/taken-ids.ts";
import type { PassState } from "../pass-state.ts";
import { groupsOf, membersOf } from "../pending.ts";
import type { PendingFinding } from "../pending.types.ts";
import type { TicketGroup } from "../settle-group.types.ts";
import { withAlso } from "../settle-group/filing-ticket.ts";
import { withAge } from "../settle-group/finding-age.ts";
import { runKeysOf } from "../settle-group/tracker-search.ts";
import { fileMovedGroup, movedMeta } from "./moved.ts";
import type { Bound, BoundGroup, Sent } from "./moved.types.ts";

/**
 * Send what `bound` holds to the boards that own its repositories, one filing for each defect, and hold what they have not taken.
 * @param state the pass
 * @param bound the pass's findings that are not this board's to file
 */
export async function sendElsewhere(state: PassState, bound: readonly Bound<PendingFinding>[]): Promise<void> {
  const memberOf = new Map(bound.map((each) => [each.finding.id, each]));
  const parts = Map.groupBy(bound, ({ moved }) => moved.movedTo.toLowerCase());
  const groups = parts.values().flatMap((part) => groupsOf(part.map(({ finding }) => finding)) as TicketGroup[]).toArray();
  for (const group of groups) await sendGroup(state, group, boundOf(group, memberOf));
}

/**
 * The members of `group`, each with its repository, as `memberOf` has them. PURE.
 * @param group findings of one defect, the one that stands for them first
 * @param memberOf what was collected, by the finding's id
 */
function boundOf(group: TicketGroup, memberOf: ReadonlyMap<string, Bound>): BoundGroup {
  const [first, ...others] = membersOf(group).map(({ id }) => present(memberOf.get(id), "the finding bound for another board"));
  return [first, ...others];
}

/**
 * Send the findings of `group`, unless the last try for one of them was a short while ago or a call is putting one into a ticket here (HEY-674), and hold each one the owning board has not taken.
 * @param state the pass
 * @param group findings of one defect, the one that stands for them first
 * @param members the same findings, each with its repository
 */
async function sendGroup(state: PassState, group: TicketGroup, members: BoundGroup): Promise<void> {
  const { stateDir } = state.ctx.settings;
  const ids = members.map(({ finding }) => finding.id);
  const isResting = ids.some((id) => state.isResting(id));
  const isSent = !isResting && didTake(stateDir, ids, "pass");
  if (isSent) await releasingAfter(stateDir, ids, () => fileMovedGroup(state.movedPass(), members, sentFor(state, group)));
  const untaken = members.filter(({ finding }) => !state.isDone(finding.id) && !state.isAside(finding.id));
  for (const member of untaken) holdUntaken(state, member, isSent || state.isResting(member.finding.id) ? refusedWords(member) : waitingWords(member));
}

/**
 * The one filing sent for `group`. A group a person released names no finder, so the owning board joins it only to a ticket that names its title.
 * @param state the pass
 * @param group findings of one defect, the one that stands for them first
 */
function sentFor(state: PassState, group: TicketGroup): Sent {
  const filing = withAge(withAlso(state, group), group.first, { now: state.at, staleDays: state.ctx.settings.filing.staleDays });
  return group.released === true ? filing : { ...filing, foundBy: runKeysOf(group) };
}

/**
 * Why a finding that was itself tried is held. PURE.
 * @param member the finding and its repository
 */
const refusedWords = (member: Bound): string => `the board that owns ${member.moved.movedTo} did not take it at the last try`;

/**
 * Why a finding that waits for another of its defect is held. PURE.
 * @param member the finding and its repository
 */
const waitingWords = (member: Bound): string => `it waits to be sent with a finding of the same defect that the board that owns ${member.moved.movedTo} did not take at the last try`;

/**
 * Hold a finding that the board that owns its repository has not taken, so that it is still known once its run has left the queue.
 * @param state the pass
 * @param member the finding and its repository
 * @param why why it has not been taken
 */
function holdUntaken(state: PassState, member: Bound, why: string): void {
  const { finding } = member;
  const reason = `${finding.runKey}'s worker found "${finding.title}": ${why}`;
  state.holdAside(finding.id, { key: null, since: finding.since, reason, act: "no board action: the board sends it again" }, movedMeta(finding));
}
