// @ts-check
/** What a filing pass has gathered and not settled yet (HEY-265): the detector items, findings and writer requests that the daily cap governs, and the groups they are filed in. PURE. */
import { inDrainOrder, mostSerious } from "./drain-order.ts";
import type { Severity } from "./drain-order.types.ts";
import { groupHeld } from "./held/held.ts";
import type { Pending, PendingFinding, PendingGroup, SeverityField } from "./pending.types.ts";

/**
 * Every filing of `group`, the one that is filed first. PURE.
 * @param group the filings that say one thing
 */
export const membersOf = (group: PendingGroup): readonly Pending[] => [group.first, ...group.others];

/**
 * `pending` in groups of the same defect, in the order they are filed. PURE.
 * @param pending what the pass has gathered
 */
export function groupsOf(pending: readonly Pending[]): PendingGroup[] {
  const byId = new Map(pending.map((each) => [each.id, each]));
  const groups = groupHeld(pending.map(({ id, title, runKey, since }) => ({ id, title, runKey, since, why: "cap", escalation: null })));
  return inDrainOrder(groups.map(({ id, members }) => groupOfMembers(byId.get(id) as Pending, members.map((member) => byId.get(member.id) as Pending))));
}

/**
 * The group of `members`: a person's released filing is the one filed, else the oldest. PURE.
 * @param oldest the member that was seen first
 * @param members every member
 */
function groupOfMembers(oldest: Pending, members: readonly Pending[]): PendingGroup {
  const first = members.find(({ released }) => released) ?? oldest;
  const others = members.filter((each): each is PendingFinding => each !== first && each.kind === "finding");
  return { first, others, released: first.released, since: oldest.since, ...severityField(mostSerious(members.map(({ severity }) => severity))) };
}

/**
 * `severity` as the optional field it is. PURE.
 * @param severity a filing's severity, or undefined when nobody marked it
 */
export const severityField = (severity: Severity | undefined): SeverityField => (severity === undefined ? {} : { severity });
