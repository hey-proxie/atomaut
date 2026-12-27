/**
 * This module is pure and deterministic: it asks no provider and reads nothing.
 */
import type { EscalationNoteInput } from "./engineer-escalation.types.ts";
/** The author chose it: 2.3 times the Haiku trial's peak and under every worker's p90, and not yet tuned from the decision log's `escalate` lines. */
export const ESCALATE_TURNS = 300;

export const isHaiku = (model: string | null): boolean => model !== null && /haiku/i.test(model);

/**
 * The sentence an escalated worker's brief and the row comment carry: who, why, and what is kept.
 * @param given the escalated worker's session and the reason it escalates
 * @param given.session the session that started the row on Haiku
 * @param given.reason the cap that was reached, in words
 */
export function escalationNote({ session, reason }: EscalationNoteInput): string {
  return `THIS IS A RESTART ON SONNET (#4630). \`${session}\` started this row on Haiku and ${reason}, so it was ended and you replace it, on Sonnet at high effort. `
    + "Its claim, branch and worktree are unchanged and nothing was released: read the row and its pull request, then `git log origin/main..HEAD` and `git status`, and continue from what is there. "
    + "The row keeps its `tier:haiku` label (the reading of how often the tier fails needs it); you are not escalated again.";
}
