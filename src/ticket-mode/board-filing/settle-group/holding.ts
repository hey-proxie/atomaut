// @ts-check
/**
 * Holding filings, with what the board would do with each in words: by a guard rail, or to be tried again after a failure.
 */
import type { PassState } from "../pass-state.ts";
import type { Holding } from "../pass-state.types.ts";
import { membersOf, placeField, severityField } from "../pending.ts";
import type { HeldPending, Pending } from "../pending.types.ts";

/**
 * Hold `members` until a later pass, for `why`. A detector's item is not: its detector names it again.
 * @param state the pass
 * @param members the filings
 * @param why what failed
 */
export function holdToRetry(state: PassState, members: readonly Pending[], why: string): void {
  for (const member of members) if (member.kind !== "detector") state.holdForRetry({ ...holdingOf(member), reason: `${why}: ${wouldWords(member)}` });
}

/**
 * Hold every member of the group that a guard rail stops.
 * @param state the pass
 * @param held the group, and why it is held
 */
export function holdGroup(state: PassState, held: HeldPending): void {
  const { group, why } = held;
  for (const member of membersOf(group)) state.holdInOrder({ ...holdingOf(member), reason: `${why.text}: ${wouldWords(member)}` }, why.why);
}

/**
 * What a held filing is, beyond why it is held. PURE.
 * @param member the filing
 */
export function holdingOf(member: Pending): Omit<Holding, "reason"> {
  const { id, title, runKey, since, severity } = member;
  return { id, title, runKey, since, ...severityField(severity), ...(member.kind === "finding" && placeField(member.filing)) };
}

/**
 * What the board would do with `member`, in words. PURE.
 * @param member the filing
 */
export function wouldWords(member: Pending): string {
  if (member.kind === "detector") return `would file ${member.title}`;
  return member.kind === "finding" ? `would file ${member.title} (found by ${member.runKey}'s worker)` : `would queue the ticket-writer request "${member.title}" (asked by ${member.runKey}'s run)`;
}
