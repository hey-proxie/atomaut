// @ts-check
/**
 * What a filing pass does with each group it has gathered (HEY-265): hold it when a guard rail does, else merge it into the ticket that already says it, else file it as one ticket. A group that stays held is compared with the tracker too,
 * when it is first held and then once a day, so a duplicate leaves the list without waiting for the cap.
 *
 * NOTHING IS LOST TO A FAILURE. A search, a relation, a comment or a filing the tracker does not take leaves the finding held, and it is tried again.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import type { Placement } from "./descent/placement.types.ts";
import { didTake, releasingAfter } from "./into-ticket/taken-ids.ts";
import type { PassState } from "./pass-state.ts";
import { membersOf } from "./pending.ts";
import type { HeldPending, PendingGroup, PendingRequest } from "./pending.types.ts";
import type { Settling, TicketGroup } from "./settle-group.types.ts";
import { fileGroup } from "./settle-group/filing-ticket.ts";
import { holdingOf, holdToRetry, wouldWords } from "./settle-group/holding.ts";
import { merge } from "./settle-group/merging.ts";
import { holdUnplaced, placed } from "./settle-group/placing.ts";
import { compared } from "./settle-group/tracker-search.ts";
import { queueRequest } from "./settle-group/writer-queueing.ts";

/** How long a held group is left before it is compared with the tracker again, and the most held groups one pass compares. */
const COMPARE_EVERY_MS = 24 * 60 * 60 * 1000;

const COMPARED_PER_PASS = 10;

/**
 * Whether `group` is filed as a ticket. PURE.
 * @param group filings of one defect, the one that stands for them first
 */
const isTicketGroup = (group: PendingGroup): group is TicketGroup => group.first.kind !== "request";

/**
 * File or merge each of `groups` in turn while the guard rails let it, and answer the ones they hold, in order.
 * @param state the pass
 * @param groups the groups, the most urgent first
 */
export async function fileInOrder(state: PassState, groups: readonly PendingGroup[]): Promise<HeldPending[]> {
  const held: HeldPending[] = [];
  for (const group of groups) {
    const why = state.holdReason(group.first.id);
    if (why !== null) held.push({ group, why });
    else if (!(await didSettle(state, group, () => settle(state, group)))) holdTaken(state, group);
  }
  return held;
}

/**
 * Compare the groups of `held` that are due for it with the tracker, merge the ones a ticket covers, and answer the rest, in order.
 * @param state the pass
 * @param held the groups the guard rails hold
 */
export async function compareHeld(state: PassState, held: readonly HeldPending[]): Promise<HeldPending[]> {
  const comparedOf = ({ group }: HeldPending): number => state.ledger.compared?.[group.first.id] ?? 0;
  const due = held.filter((each) => isTicketGroup(each.group) && state.at - comparedOf(each) >= COMPARE_EVERY_MS).toSorted((a, b) => comparedOf(a) - comparedOf(b)).slice(0, COMPARED_PER_PASS);
  const merged = new Set<HeldPending>();
  for (const each of due) {
    await didSettle(state, each.group, async () => {
      if (await isMergedWhileHeld(state, each.group as TicketGroup)) merged.add(each);
    });
  }
  return held.filter((each) => !merged.has(each));
}

/**
 * Run `settling` with the ids of `group` taken (HEY-674), so that no call puts one into a ticket meanwhile; false, and not run, when a call has taken one.
 * @param state the pass
 * @param group the group to settle
 * @param settling what settles it
 */
async function didSettle(state: PassState, group: PendingGroup, settling: Settling): Promise<boolean> {
  const { stateDir } = state.ctx.settings;
  const ids = membersOf(group).map(({ id }) => id);
  if (!didTake(stateDir, ids, "pass")) return false;
  await releasingAfter(stateDir, ids, settling);
  return true;
}

/**
 * Keep `group`, which a call has taken, held until a later pass: the call may fail.
 * @param state the pass
 * @param group the group left alone
 */
function holdTaken(state: PassState, group: PendingGroup): void {
  for (const member of membersOf(group)) state.holdForRetry({ ...holdingOf(member), reason: `a call is putting it into a ticket: ${wouldWords(member)}` });
}

/**
 * Compare the held `group` with the tracker, and merge it into the ticket that covers it, answering whether there was one. A search that failed is asked again at the next pass.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 */
async function isMergedWhileHeld(state: PassState, group: TicketGroup): Promise<boolean> {
  const covering = await compared(state, group);
  if (covering.state === "covered") await merge(state, group, covering);
  else if (covering.state === "clear") state.noteCompared(group.first.id);
  return covering.state === "covered";
}

/**
 * Settle `group`, which no guard rail holds: queued when it is a request, merged into the ticket that covers it, or filed.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 */
async function settle(state: PassState, group: PendingGroup): Promise<void> {
  if (!isTicketGroup(group)) return queueRequest(state, group.first as PendingRequest);
  if (group.first.kind === "detector") return searchAndFile(state, group, null);
  const read = await attemptAsync(() => placed(state, group));
  if (!read.ok) return holdUnplaced(state, group, read.error);
  if (read.value !== null) await searchAndFile(state, read.value.group, read.value.placement);
}

/**
 * Merge `group` into the ticket that covers it, or file it.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param placement where the ticket filed for it stands, null for a detector's item
 */
async function searchAndFile(state: PassState, group: TicketGroup, placement: Placement | null): Promise<void> {
  const covering = await compared(state, group);
  if (covering.state === "unknown") return holdToRetry(state, membersOf(group), "the tracker could not be searched");
  await (covering.state === "covered" ? merge(state, group, covering) : fileGroup(state, group, placement));
}
