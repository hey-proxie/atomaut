/** The orders that wake the session which asked a question once its answer label is removed: the answer is the removal, read from the row's timeline. */
import { ANSWER_GIVEN_WINDOW_MS, ANSWER_PREFIX, answersGiven } from "../../holds/waiting-condition.ts";
import { subjectMention, subjectRef } from "../../review/review-attribution.ts";
import { rows as codeHostRows } from "../../plugins/rows.ts";
import { defaultRun, readWithFirstWaveTogether, repoNow as repositoryNow, runBatch } from "../reads/read-memo-and-exit.ts";
import { MAX_ROW_ORDERS_PER_TICK, sessionOf } from "../vocabulary.ts";
import { liveWorkspaceLabels } from "./ended-session-labels.ts";
import type { GhRun } from "../index.types.ts";
import type { AnswerGivenInput, RowTimelineEvent } from "./answer-given-orders.types.ts";

export const answerGivenOrdersOrNone = (orders: ReturnType<typeof answerGivenOrders> = []) => orders;

/**
 * #3632: THE CLAIMANT WHOSE QUESTION WAS JUST ANSWERED -- `answer-owed`'s other half. That cause wakes the
 * ANSWERER while the label stands; nothing woke the ASKER when it came off, so an answered claimant that had
 * gone idle waited for `claim-stalled`'s next nudge, up to 120 minutes (#3566 sat 44 past its answer).
 *
 * PAID ONLY BY A CLAIMED ROW TOUCHED INSIDE THE WINDOW: removing a label writes `updatedAt`, so a row not
 * updated since `ANSWER_GIVEN_WINDOW_MS` cannot hold a removal in it and is never read, and the per-row
 * timeline is the same read the bare-label cause makes. `null` for a refused timeline, never an order from
 * a guess. NO ORDER FOR A CLAIMANT HERDR SAYS IS NOT LIVE (`liveWorkspaceLabels`), the same reading
 * `withoutEndedAnswerSessions` uses; when herdr will not say (`null`), the order is made, as there.
 *
 * (#3566, slice 3) THE TIMELINES ARE ASKED TOGETHER (`readWithFirstWaveTogether`): the lane cost the SUM of its per-row reads, 11 calls and 11.9 s of a
 * 46.6 s gate in one run at load 45.5. EVERY touched live row is read, even when `MAX_ROW_ORDERS_PER_TICK` would have stopped the old loop early,
 * because a row's order count is known only after its timeline is read, so no smaller set is provably enough; the orders are still the first
 * `MAX_ROW_ORDERS_PER_TICK`, in the order the rows came. herdr is asked ONCE, before the read, because the rehearsal runs the read twice.
 *
 *
 * @param given the tick's inputs, by name
 * @param given.openRows the tracker's open rows, as this tick read them
 * @param given.run the `gh` seam the row timelines are read through
 * @param given.nowMs the gate's clock, for the touched window (`ANSWER_GIVEN_WINDOW_MS`)
 * @param given.agents herdr's live sessions, or `null` when herdr will not say
 * @param given.batch the default is `runBatch` for `gh` itself and none for a `run` handed in
 */
export function answerGivenOrders({ openRows = [], run = defaultRun, nowMs = Date.now(), agents = liveWorkspaceLabels, batch = run === defaultRun ? runBatch : undefined }: AnswerGivenInput) {
  const touched = openRows.filter((row) => sessionOf(row) !== null
    && nowMs - Date.parse(String(row.updatedAt)) <= ANSWER_GIVEN_WINDOW_MS);
  if (touched.length === 0) return [];
  const live = agents();
  const askable = touched.filter((row) => live === null || live.includes((sessionOf(row) as string)));
  return readWithFirstWaveTogether((read) => answerGivenOrdersFromTimelines(askable, read, nowMs), { run, batch });
}

/**
 * @param rows touched, claimed and live
 * @param run how `gh` is run, for the row timelines
 * @param nowMs the gate's clock, in milliseconds
 */
function answerGivenOrdersFromTimelines(rows: any[], run: GhRun, nowMs: number) {
  const orders = [];
  for (const row of rows) {
    orders.push(...answerGivenOrdersOfRow(row, run, nowMs));
    if (orders.length >= MAX_ROW_ORDERS_PER_TICK) return orders.slice(0, MAX_ROW_ORDERS_PER_TICK);
  }
  return orders;
}

function answerGivenOrdersOfRow(row: any, run: GhRun, nowMs: number) {
  const claimant = (sessionOf(row) as string);
  const timeline = readRowTimeline(Number(row.number), run);
  return answersGiven(timeline, claimant, nowMs).map((given) => answerGivenOrder(row, claimant, given));
}

/**
 * This row/PR's own `labeled`, `unlabeled` and `commented` timeline events, projected to the fields
 * `bareAnswerLabel` and `answersGiven` read -- never the whole payload, which on a long-lived row carries
 * every review, commit and cross-reference too. `actor` is the account that wrote the event and `id` is a
 * comment's own id (#3632).
 *
 * `null` ON A REFUSED READ, NEVER `[]`: an empty timeline would read every outstanding `answer:` label on
 * it as bare, which is the false-positive direction a refused read must not produce (`readCommitShas`'s
 * own rule, applied here).
 * @param number the row's or pull request's number
 * @param run how `gh` is run, `defaultRun` by default
 */
export function readRowTimeline(number: number, run: GhRun = defaultRun): RowTimelineEvent[] | null {
  try {
    return codeHostRows().rowTimelineOf({ repo: repositoryNow(), number, run });
  } catch {
    return null;
  }
}

/**
 * One order: tell `claimant` that `answered`'s question on `row` was answered, with where the answer is.
 * @param row the row or pull request the question was on
 * @param claimant the session that claimed the row and is told
 * @param given the answer's author, the removal and the answering comment, from `answersGiven`
 */
function answerGivenOrder(row: any, claimant: string, given: ReturnType<typeof answersGiven>[number]) {
  const where = answerLocation(given);
  const { answered, removedAt } = given;
  return {
    session: claimant,
    cause: "answer-given",
    subject: `row-${subjectRef(row.repoKey, row.number)}`,
    discriminator: `${answered}/${removedAt}`,
    prompt: answerGivenPrompt(row, given, where),
    causeKey: `${claimant}/answer-given/row-${subjectRef(row.repoKey, row.number)}/${answered}/${removedAt}`,
  };
}

function answerLocation({ removedBy, commentId }: ReturnType<typeof answersGiven>[number]): string {
  return commentId === null
    ? `${removedBy ?? "the account that removed it"} posted no comment before removing it, so read the row's most recent comments`
    : `the answer is comment ${commentId}, the newest by ${removedBy} at or before the removal -- \`gh api repos/${repositoryNow()}/issues/comments/${commentId} --jq .body\``;
}

// eslint-disable-next-line unicorn/prefer-default-parameters -- `removedBy` is `null` for a removal nobody can be named for, and an undefined-only default would not cover it
function answerGivenPrompt(row: any, { answered, removedAt, removedBy }: ReturnType<typeof answersGiven>[number], where: string): string {
  return `${subjectMention(row)}: YOUR QUESTION WAS ANSWERED. \`${ANSWER_PREFIX}${answered}\` was removed at ${removedAt} by ${removedBy ?? "an unknown account"}, `
    + `and removing it IS ${answered}'s answer -- ${where}.\n`
    + "Act on it: the row is yours again, and nothing else will tell you it moved.";
}

