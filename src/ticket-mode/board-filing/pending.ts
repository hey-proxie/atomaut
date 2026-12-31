// @ts-check
/** What a filing pass has gathered and not settled yet (HEY-265): the detector items, findings and writer requests that the daily cap governs, and the groups they are filed in. PURE. */
import type { Text } from "./descent/subject.types.ts";
import { inDrainOrder, mostSerious } from "./drain-order.ts";
import type { Severity } from "./drain-order.types.ts";
import { groupHeld } from "./held/held.ts";
import { placeOf } from "./held/place.ts";
import type { Pending, PendingFinding, PendingGroup, PlaceField, SeverityField } from "./pending.types.ts";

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
  const groups = groupHeld(pending.map((each) => ({ id: each.id, title: each.title, runKey: each.runKey, since: each.since, why: "cap", escalation: null, ...(each.kind === "finding" && placeField(each.filing)) })));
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
 * The place a finding's filing names, as the optional field it is. PURE.
 * @param filing the title and description the finding is filed with
 */
export function placeField(filing: Text): PlaceField {
  const place = placeOf(filing);
  return place === undefined ? {} : { place };
}

/**
 * `severity` as the optional field it is. PURE.
 * @param severity a filing's severity, or undefined when nobody marked it
 */
export const severityField = (severity: Severity | undefined): SeverityField => (severity === undefined ? {} : { severity });
