/**
 * The keys of stuck causes and the subjects they name, the escalation label, and the small facts an escalation keys its comments and memory by.
 */
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";

/**
 * A TRIPPED BREAKER MUST REACH A SESSION, NOT A JOURNAL.
 *
 * `MAX_DELIVERIES` is a circuit breaker and the reasoning behind it is sound -- an unresolvable cause
 * would otherwise burn a `sonnet`/`high` turn every twenty minutes forever. What was missing is the half
 * every real breaker has: TRIPPING RAISES AN ALARM. This one wrote `STUCK <key>` to stderr in a systemd
 * journal and stopped.
 *
 * MEASURED 2026-09-21: `ceo/lane-backlog-unpromoted/row-1234` and `ceo/chairman-blocked/0` both tripped.
 * The tick printed `STUCK` every two minutes for over half an hour. `ceo` had two live questions it
 * could no longer be asked, every session read idle, and THE ONLY THING THAT NOTICED WAS THE CHAIRMAN
 * SAYING "the AI agents have all stopped completely".
 *
 * `answer:ceo` IS THE DESTINATION (#2636), NOT `needs:chairman`. A stuck row is a row the SESSIONS could not clear,
 * which is `ceo`'s to unstick; `needs:chairman` now means only what the chairman alone can do (an account, admin,
 * money, a legal act) or a choice `ceo` cannot make, and a briefing that exists to be short. `answer:<session>` is
 * the org's own "a named session owes an answer here": the `answer-owed` cause delivers it (`answerOrders`), removing
 * the label IS the act of answering, and `ESCALATION_LABEL` is set by nobody but this function.
 *
 * THE READER SEES EVERY PLACE THE LABEL CAN SIT (`rowsOwingAnswers`): open issues, `readPrs`'s open PRs, closed ISSUES still
 * owing (#2202) and pull requests that are no longer open, merged or closed unmerged (#2641, `readClosedAnswerRows`).
 * `gh issue edit` accepts a PR number for labels, so both subjects `stuckRowOf` yields can be labelled, and
 * `trunkRedOrders` names the MERGED pull request as its subject: a red `main` nobody fixes lands its `answer:ceo` on a
 * merged PR, which the reader now asks for by label name. Until #2641 that label was set and read by nothing;
 * `needs:chairman` never reached that case either (`readChairmanBlocked` is `issue list --state open`).
 *
 * SUBJECT-DERIVED, because a causeKey is not a row. `row-1234` and `pr-1837` carry their number; a
 * subject like `chairman` or `ready-queue` names no row and cannot be labelled, so it is reported and
 * skipped rather than guessed at -- labelling the wrong row would be worse than labelling none.
 *
 * A DECLARED CODE REPOSITORY'S RED ESCALATES BY A ROW FILED IN THE PRIMARY'S TRACKER, NOT BY A LABEL (#3086). Its subject
 * carries the repository's key (`pr-agent-org#56`, or `trunk-agent-org-<sha8>` when no merged pull request is known:
 * `trunkRedOrders`, #3079), and the bare number would label the primary's own #56, so {@link stuckRowOf} still answers
 * `null` for it. The place the escalation must land is one `ceo` READS, and the two candidates were measured against
 * the reader: a label on the merged atomaut pull request sits where `readClosedAnswerRows` never looks (it asks the
 * primary's repository only, for a code-only scope as for any other), so it would be set and read by nobody, which is the
 * state #2641 ended for the primary. An OPEN ISSUE carrying `answer:ceo` in the primary's tracker is read by every
 * tick's `answer-owed` cause with no change to the reader. Filing costs one issue per stuck red, once (the ledger, and
 * {@link fileRepositoryRow}'s own look for an open one when the ledger could not be written), and it is the only
 * half that works for the `trunk-<key>-<sha8>` subject, which names no pull request at all.
 *
 * @param causeKey the cause key, `<session>/<cause>/<subject>/...`.
 *  @returns the row to label, or `null` when the key names none
 */
export function stuckRowOf(causeKey: string): number | null {
  const subject = stuckSubjectOf(causeKey);
  return subject?.repoKey === "" ? subject.number : null;
}

/**
 * `row-<n>`, `pr-<n>` or `pr-<key>#<n>` (a pull request or row), `epic-<n>` or `epic-<key>#<n>` (an epic: `epic-finished` and
 * `epic-unfiled` subject it so, #4044), or `trunk-<key>-<sha8>` (a red with no merged pull request known).
 */
const STUCK_SUBJECT = /\/(?:(?:row|pr|epic)-(?:([a-z][\w-]*)#)?(\d+)|trunk-([a-z][\w-]*)-([0-9a-f]{8}))(?:\/|$)/;

/**
 * What a cause key's subject names: the primary's row (`repoKey` empty), a pull request of a keyed repository, or a keyed
 * repository's red with no pull request. `null` when it names none.
 * @param causeKey the cause key whose subject is read.
 */
export function stuckSubjectOf(causeKey: string): { repoKey: string; number: number | null; sha8: string | null; } | null {
  const match = STUCK_SUBJECT.exec(String(causeKey ?? ""));
  if (match === null) return null;
  return { repoKey: match[1] ?? match[3] ?? "", number: match[2] === undefined ? null : Number(match[2]), sha8: match[4] ?? null };
}

/**
 * The label a stuck cause's row is escalated with: `ceo` owes an answer there (#2636). Not `CHAIRMAN_LABEL`, which
 * is for a wait only a person can end and is set by nobody automatically.
 */
export const ESCALATION_LABEL = `${ANSWER_PREFIX}ceo`;

/**
 * The cause kind a key carries: `<session>/<cause>/<subject>/...`, the segment `stuckSubjectOf` splits around.
 * @param key the cause key.
 */
export const causeKindOf = (key: string) => key.split("/")[1] ?? "";

/**
 * What the escalation needs from outside: write a comment, and read the session's state. Injected so a test reaches neither `gh` nor herdr.
 */
export type Asker = { post: (row: number, body: string) => void, stateOf: (session: string) => string, now: () => number };

/** How long a cleared cause that is still true waits before it is asked about once more (#3874). */
export const REASK_AFTER_MS = 60 * 60_000;

/**
 * The session a cause key opens with; `engineers` is the pool and is no session.
 * @param key the cause key.
 */
export const sessionOfKey = (key: string) => key.split("/")[0];

/**
 * The comment's marker for a cause's re-ask: its presence on the row is how "once" is read back, with no ledger line.
 * @param key the cause key.
 */
export const reaskMarker = (key: string) => `<!-- stuck-reask: ${key} -->`;

/**
 * The first escalation's marker: with {@link commentAwaitsLabel}, how a retry after a failed label knows the question is already on the row.
 * @param key the cause key.
 */
export const escalationMarker = (key: string) => `<!-- stuck-escalation: ${key} -->`;

/**
 * Why the session a cause was addressed to cannot answer now, or `null`. A key opens with that session; `engineers` is
 * the pool and names none.
 * @param key the cause key.
 * @param unavailable the reason the session is out of allowance, or `null`.
 */
export function outageOf(key: string, unavailable: (label: string) => string | null): string | null {
  const session = key.split("/")[0];
  return session === "engineers" ? null : unavailable(session);
}
