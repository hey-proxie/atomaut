// @ts-check
/** What a filing pass has gathered and not settled yet (HEY-265): the detector items, findings and writer requests that the daily cap governs, and the groups they are filed in. PURE. */
import type { HoldReason } from "./agent-hold.ts";
import { type Drainable, inDrainOrder, mostSerious, type Severity } from "./drain-order.ts";
import { groupHeld } from "./held.ts";
import type { Asked } from "./writer-requests.ts";

/** What a ticket is filed with, beyond what every filing shares: its title and description, who it is filed as and the Decisions entry's text. */
export type Filing = Readonly<{ title: string; description: string; who: string; decision: string }>;

/** What every unsettled filing says of itself. `runKey` is null for the board's own detector item. */
type Base = Drainable & Readonly<{ id: string; title: string }>;

/** A detector item that is due, with the target a covering ticket names. */
export type PendingDetector = Base & Readonly<{ kind: "detector"; runKey: null; target: string; filing: Filing }>;
/** A worker's finding. */
export type PendingFinding = Base & Readonly<{ kind: "finding"; runKey: string; filing: Filing; exempt: boolean }>;
/** A run's request to the ticket writer. */
export type PendingRequest = Base & Readonly<{ kind: "request"; runKey: string; asked: Asked }>;
export type Pending = PendingDetector | PendingFinding | PendingRequest;

/** Filings that say the same thing, filed as one ticket: `first` is the one that is filed, and `others` are recorded under its ticket. Only findings are ever grouped. */
export type PendingGroup = Drainable & Readonly<{ first: Pending; others: readonly PendingFinding[] }>;

/** A group that a guard rail holds, and why. */
export type HeldPending = Readonly<{ group: PendingGroup; why: HoldReason }>;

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
export const severityField = (severity: Severity | undefined): Readonly<{ severity?: Severity }> => (severity === undefined ? {} : { severity });
