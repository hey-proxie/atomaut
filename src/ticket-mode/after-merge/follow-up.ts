/**
 * A failed check's follow-up, as the checks file and the board's answers write it and as the code holds it. Both write "decided: none" as `followUp: null`, which every release reads; in memory it is `hasNoFollowUp`,
 * so that `followUp` left out says one thing alone: that nothing is decided. PURE.
 */
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { CheckRecord } from "./check-record.types.ts";
import type { HeldFollowUp, HeldNone, Written, WrittenNone } from "./follow-up.types.ts";

/**
 * Whether a follow-up is decided: filed as `followUp`, or none (`hasNoFollowUp`).
 */
export const isFollowUpDecided = ({ followUp, hasNoFollowUp }: HeldFollowUp): boolean => followUp !== undefined || hasNoFollowUp === true;

/**
 * What a decision for `writer` puts on a check.
 * @param writer the writer request the follow-up was filed by, or null for none
 */
export const followUpOf = (writer: string | null): Pick<CheckRecord, "followUp" | "hasNoFollowUp"> => (writer === null ? { hasNoFollowUp: true } : { followUp: writer });

/**
 * `check` as written, read into how it is held.
 * @param check the check as the file or an answer wrote it
 */
export function followUpRead<T extends HeldFollowUp>(check: Written<T>): T | HeldNone<T> {
  if (check.followUp !== null) return check;
  return { ...withoutKeys(check as WrittenNone<T>, "followUp"), hasNoFollowUp: true };
}

/**
 * `check` as it is written, to the file and to an answer.
 * @param check the check as it is held
 */
export function followUpWritten<T extends HeldFollowUp>(check: T): Written<T> {
  const { hasNoFollowUp, ...rest } = check;
  return hasNoFollowUp === true ? { ...rest, followUp: null } : check;
}
