// @ts-check
/**
 * The workers' findings of one pass that are bound for other boards (HEY-420), sent once every run is read. Findings for one repository are grouped as this board's own are (`pending.ts`), so one defect that several workers worded
 * differently is sent once, and the outcome of that send (`moved.ts`) is each member's.
 */
import { fileMovedGroup, movedMeta } from "./moved.ts";
import type { Bound, BoundGroup, Sent } from "./moved.types.ts";
import type { PassState } from "./pass-state.ts";
import { groupsOf, membersOf } from "./pending.ts";
import type { PendingFinding } from "./pending.types.ts";
import { runKeysOf, withAlso } from "./settle-group.ts";
import type { TicketGroup } from "./settle-group.types.ts";

/** How the reason starts for a finding that was not itself tried, but waits for another of its defect. */
const WAITS_WITH = "it waits to be sent with a finding of the same defect that ";

/**
 * Send what `bound` holds to the boards that own its repositories, one filing for each defect, and hold what they have not taken.
 * @param state the pass
 * @param bound the pass's findings that are not this board's to file
 */
export async function sendElsewhere(state: PassState, bound: readonly Bound[]): Promise<void> {
  const memberOf = new Map(bound.map((each) => [each.finding.id, each]));
  const parts = Map.groupBy(bound, ({ moved }) => moved.movedTo.toLowerCase());
  const groups = parts.values().flatMap((part) => groupsOf(part.map(({ finding }) => finding as PendingFinding)) as TicketGroup[]).toArray();
  for (const group of groups) await sendGroup(state, group, membersOf(group).map(({ id }) => memberOf.get(id)!) as unknown as BoundGroup);
}

/**
 * Send the findings of `group`, unless the last try for one of them was a short while ago, and hold each one the owning board has not taken.
 * @param state the pass
 * @param group findings of one defect, the one that stands for them first
 * @param members the same findings, each with its repository
 */
async function sendGroup(state: PassState, group: TicketGroup, members: BoundGroup): Promise<void> {
  const isSent = members.every(({ finding }) => !state.isResting(finding.id));
  if (isSent) await fileMovedGroup(state.movedPass(), members, sentFor(state, group));
  const untaken = members.filter(({ finding }) => !state.isDone(finding.id) && !state.isAside(finding.id));
  for (const member of untaken) holdUntaken(state, member, isSent || state.isResting(member.finding.id) ? "" : WAITS_WITH);
}

/**
 * The one filing sent for `group`. A group a person released names no finder, so the owning board joins it only to a ticket that names its title.
 * @param state the pass
 * @param group findings of one defect, the one that stands for them first
 */
function sentFor(state: PassState, group: TicketGroup): Sent {
  const filing = withAlso(state, group);
  return group.released === true ? filing : { ...filing, foundBy: runKeysOf(group) };
}

/**
 * Hold a finding that the board that owns its repository has not taken, so that it is still known once its run has left the queue.
 * @param state the pass
 * @param member the finding and its repository
 * @param lead empty when the last try was of this finding, else {@link WAITS_WITH}
 */
function holdUntaken(state: PassState, member: Bound, lead: string): void {
  const { finding, moved } = member;
  const untaken = lead === "" ? "did not take it at the last try" : "did not take at the last try";
  const reason = `${finding.runKey}'s worker found "${finding.title}": ${lead}the board that owns ${moved.movedTo} ${untaken}`;
  state.holdAside(finding.id, { key: null, since: finding.since, reason, act: "no board action: the board sends it again" }, movedMeta(finding));
}
