/**
 * Split out of `src/waiting-condition.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: AnswerRemoval, answerOwedBy, answersOwedBy, notAnAnswerToReport. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { ANSWER_PREFIX } from "./project-vocabulary.ts";

/** One `answer:` removal read against the claim: the session its label names, the claimant, and the three tests of the answer-given window. */
type AnswerRemoval = { answer: string; claimant: string; reapplied: boolean; inWindow: boolean; removedAt: string; claimedAt: string; };

/**
 * Whether an `answer:` removal is not one of the claimant's answers to report: it names no session, it names the claimant itself, the label went back on
 * after it, it falls outside the answer-given window, or it predates the claim.
 * @param reading the removal: `answer` is the session its label names (`""` for none), `claimant` the `session:` label's holder, `reapplied` whether the
 *   label went back on, `inWindow` whether the removal falls inside {@link ANSWER_GIVEN_WINDOW_MS}, `removedAt` when the label came off and `claimedAt` when the claim took the row
 */
export function notAnAnswerToReport(reading: AnswerRemoval): boolean {
  const { answer, claimant, reapplied, inWindow, removedAt, claimedAt } = reading;
  if (answer === "" || answer === claimant) return true;
  return reapplied || !inWindow || removedAt < claimedAt;
}

/**
 * The session that owes an answer on this row, or `null`.
 *
 * A LABEL AND NOT AN ASSIGNEE, and the data decided that rather than taste: `repos/:o/:r/assignees`
 * answers with FOUR accounts which the EIGHT sessions share, so an assignee structurally cannot say
 * WHICH session owes the answer -- the only thing this needs to express.
 *
 * ONE PER SESSION, NOT ONE PER INSTANCE, so it joins `session:*` and `hold:*` rather than rotting the
 * vocabulary the way `branch:agent/...` and `worktree:/private/tmp/...` already have.
 *
 * AN EMPTY SESSION NAME IS NOT A SESSION. A bare `answer:` names nobody, so it is no more a referent than
 * `blocked` is -- and a wait on nobody is exactly the referent-less claim this module exists to refuse.
 * It reads as NOT waiting, which leaves the row visible for someone to find: the same fail-open choice
 * `notBeforeDate` makes for a malformed date.
 *
 * FIRST MATCH WINS on a row carrying two. That cannot happen by the label's own rule (one per session),
 * and if it ever does, naming one owner beats naming none -- the row is held either way, and the
 * `answer-owed` cause wakes BOTH of them independently.
 *
 * @returns
 */
export function answerOwedBy(row: { labels?: ({ name?: string; } | string)[]; }): string | null {
  return answersOwedBy(row)[0] ?? null;
}

/**
 * EVERY session that owes an answer on this row, in label order -- `answerOwedBy` is this list's first
 * entry, so there is ONE decision about what counts as a session name (#2202). The close path needs the
 * whole list rather than the first: a row that closes while two sessions owe it an answer has two
 * questions outstanding, and naming one of them would be the silent-void defect at half the size.
 *
 * WHY THE CLOSE PATH ASKS AT ALL. This wait is the one that is EXTINGUISHED rather than cleared by an
 * unrelated event: `readOpenRows` is `--state open`, so the instant a merge closes the row it leaves the
 * population `answer-owed` reads, and the wake stops with nothing saying it stopped. Measured
 * 2026-09-22 on #1936, #1970 and #2034 -- each labelled 5m23s to 14m45s before a merged PR closed it,
 * none of the three questions ever answered (`docs/operational-lessons.md`, "a merged PR's close voids
 * `answer:<session>`"). A waiting condition must clear ITSELF, and being answered is the only event that
 * may do it.
 *
 * @returns
 */
export function answersOwedBy(row: { labels?: ({ name?: string; } | string)[]; }): string[] {
  const sessions = [];
  for (const label of row?.labels ?? []) {
    const name = String((label as any)?.name ?? label);
    if (!name.startsWith(ANSWER_PREFIX)) continue;
    const session = name.slice(ANSWER_PREFIX.length).trim();
    if (session) sessions.push(session);
  }
  return sessions;
}
