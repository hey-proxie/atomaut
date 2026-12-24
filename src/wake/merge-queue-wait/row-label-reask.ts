/**
 * The comments and label of a stuck row, read and written on the row: the question an escalation asks, and the re-ask once a cleared label is still owed one.
 */
import { rows } from "../../plugins/rows.ts";
import { defaultRun } from "../exit-and-limits.ts";
import { readAgent } from "../fyi-queue.ts";
import { herdrReason } from "../../agents/herdr-agents.ts";
import { MAX_DELIVERIES } from "../fyi-delivery-and-limits.ts";
import { ESCALATION_LABEL, REASK_AFTER_MS, escalationMarker, reaskMarker, sessionOfKey, type Asker } from "./stuck-cause-keys.ts";

/**
 * The target session's state as herdr reports it, read the way {@link notReadyWhy} reads an agent, or why it could not be read. Never throws: the
 * state is context in a comment and its absence must not stop the escalation.
 * @param session the session's name, such as `ceo`.
 * @param run the seam the agent is read through, `defaultRun` by default.
 */
export function sessionStateOf(session: string, run: (args: string[]) => string = defaultRun) {
  if (session === "engineers") return "a pool, not a session";
  return herdrStatusOf(session, run);
}

function herdrStatusOf(session: string, run: (args: string[]) => string): string {
  try {
    return readAgent(run, session).status;
  } catch (err: any) {
    return `unreadable (${herdrReason(err)})`;
  }
}

/**
 * Write the escalation's question UNLESS it is already on the row, unanswered by a label (#3874, review of #328). The comment goes first so a label never stands
 * bare, which means a label that then FAILS leaves a comment and no ledger record, and the next tick retries: without this it posted the same question again
 * every tick the label kept failing. The row is the state, so the retry reads it: a marker comment newer than the label's last event is a question
 * that was written and not yet labelled, and only the label is owed.
 * @param given the row and the cause key the question is about.
 * @param given.row the row the question goes on.
 * @param given.key the cause key.
 * @param seams the seams `gh` and the asker go through.
 * @param seams.run the seam `gh` calls run through.
 * @param seams.ask the asker that posts the question.
 */
export function askOnce({ row, key }: { row: number; key: string; }, { run, ask }: { run: (args: string[]) => string; ask: Asker; }) {
  const waiting = commentAwaitsLabel(rowComments(row, escalationMarker(key), run), lastLabelEvent(row, run));
  if (!waiting) ask.post(row, escalationComment(key, ask.stateOf(sessionOfKey(key))));
}

/**
 * The comment an escalation leaves on its row, so that whoever reads `answer:ceo` finds what is asked there (#3874).
 * @param key the cause key the escalation is about
 * @param state the target session's state at this moment
 */
function escalationComment(key: string, state: string) {
  const session = sessionOfKey(key);
  return `${escalationMarker(key)}\n**Stuck: the tick is asking \`ceo\` about this row.** The cause \`${key}\` was delivered ${MAX_DELIVERIES} times and is still true, and `
    + `no session has acted on it. \`${session}\` is ${state} as this is written.\n\n`
    + `\`ceo\` can answer it: say what should happen to this cause, then remove \`${ESCALATION_LABEL}\`. If the cause is still true `
    + `${REASK_AFTER_MS / 60_000} minutes after that, the tick asks once more.\n`;
}

/**
 * Is there a marked comment written after the label's last event (or with no label event at all)? That is a question posted whose label never landed.
 * @param comments the row's comments, each with its time and whether it is marked.
 * @param last the label's last event, or `null` when it never had one.
 */
const commentAwaitsLabel = (comments: { at: number; marked: boolean; }[], last: { at: number; } | null) => comments.some((c) => c.marked && (last === null || c.at > last.at));

/**
 * Ask once more about a cause whose `answer:ceo` was REMOVED and which is still true an hour later (#3874). Removal is an answer, so an
 * unchanged cause stays quiet for that hour; after it, the answer has not changed what the cause measures, and silence for good is the
 * defect (#3289: 30 `STUCK` lines, 31 `ALREADY ESCALATED`, nobody asked). The row is the state, so nothing here touches the ledger: the label's last
 * event says when it came off, and a comment carrying {@link reaskMarker} says it was already re-asked. Two reads, the second only once the
 * first says it is due. FAILS LOUD and is retried next tick. A comment that lands before a label that does not is retried as the LABEL alone
 * ({@link commentAwaitsLabel}: the marker is newer than the removal), never a second comment.
 *
 * @param given the row and the cause key.
 * @param given.row the row the cause is asked on.
 * @param given.key the cause key.
 * @param seams the seams `gh`, the log and the asker go through.
 * @param seams.run the seam `gh` calls run through.
 * @param seams.log the seam a line is said through.
 * @param seams.ask the asker that posts the question.
 * @returns whether the cause was asked again
 */
export function reaskCleared({ row, key }: { row: number; key: string; }, { run, log, ask }: { run: (args: string[]) => string; log: (line: string) => void; ask: Asker; }): boolean {
  try {
    return reaskIfOwed({ row, key }, { run, log, ask });
  } catch (err: any) {
    log(`COULD NOT ASK AGAIN #${row} (${key}): ${String(err?.message ?? err).split("\n")[0].slice(0, 90)}\n`);
    return false;
  }
}

function reaskIfOwed({ row, key }: { row: number; key: string; }, { run, log, ask }: { run: (args: string[]) => string; log: (line: string) => void; ask: Asker; }): boolean {
  const removed = labelRemoval(row, run);
  if (removed === null || ask.now() - removed.at < REASK_AFTER_MS) return false;
  const comments = rowComments(row, reaskMarker(key), run);
  const waiting = commentAwaitsLabel(comments, removed);
  if (!waiting && comments.some((c) => c.marked)) return false;
  if (!waiting) postReask({ row, key, removed, comments, ask });
  rows().addLabelToRow({ number: row, label: ESCALATION_LABEL, run });
  log(`ASKED AGAIN #${row} -> ${ESCALATION_LABEL} (${key}: label removed ${Math.round((ask.now() - removed.at) / 60_000)} minutes ago, cause still true)\n`);
  return true;
}

function postReask({ row, key, removed, comments, ask }: { row: number; key: string; removed: { at: number; by: string; }; comments: { id: number; login: string; at: number; marked: boolean; }[]; ask: Asker; }): void {
  const answer = comments.filter((c) => c.login === removed.by && c.at <= removed.at).pop();
  ask.post(row, reaskComment({ key, removed, answer, elapsedMs: ask.now() - removed.at, state: ask.stateOf(sessionOfKey(key)) }));
}

/**
 * When the escalation label last came off the row and who took it off, or `null` when its last event is not a removal (it is on the row, or never was).
 * @param row the row's number.
 * @param run the seam `gh` calls run through.
 */
function labelRemoval(row: number, run: (args: string[]) => string): { at: number; by: string; } | null {
  const last = lastLabelEvent(row, run);
  return last === null || last.event !== "unlabeled" ? null : { at: last.at, by: last.by };
}

/**
 * The escalation label's last event on the row, `null` when it never had one.
 * @param row the row's number.
 * @param run the seam `gh` calls run through.
 */
function lastLabelEvent(row: number, run: (args: string[]) => string): { event: string; at: number; by: string; } | null {
  return rows().lastLabelEventOf({ number: row, label: ESCALATION_LABEL, run });
}

/**
 * Every comment on the row as `{ id, login, at, marked }`, `marked` being "carries `marker`".
 * @param row the row's number.
 * @param marker the text a comment must carry to be marked.
 * @param run the seam `gh` calls run through.
 */
export function rowComments(row: number, marker: string, run: (args: string[]) => string): { id: number; login: string; at: number; marked: boolean; }[] {
  return rows().markedCommentsOf({ number: row, marker, run });
}

/**
 * The re-ask: elapsed time, who removed the label and the comment they most likely answered with (their last before the removal), by id.
 * @param given the facts of the re-ask: the cause, who removed the label and when, and the answer it followed.
 * @param given.key the cause key.
 * @param given.removed when the label came off, and who took it off.
 * @param given.removed.at when the label came off, epoch ms.
 * @param given.removed.by the login that took it off.
 * @param given.answer the comment they most likely answered with, if any.
 * @param given.answer.id the id of that comment.
 * @param given.elapsedMs the time since the label came off, in ms.
 * @param given.state the addressed session's state now.
 */
function reaskComment({ key, removed, answer, elapsedMs, state }: { key: string; removed: { at: number; by: string; }; answer?: { id: number; }; elapsedMs: number; state: string; }) {
  const earlier = answer === undefined ? `no comment of theirs came before it` : `their earlier answer is comment ${answer.id}`;
  return `${reaskMarker(key)}\n**Asked again: the cause is still true.** \`${ESCALATION_LABEL}\` was removed by @${removed.by} `
    + `${Math.round(elapsedMs / 60_000)} minutes ago (${new Date(removed.at).toISOString()}); ${earlier}. `
    + `The cause \`${key}\` was delivered ${MAX_DELIVERIES} times, no session has acted on it, and \`${sessionOfKey(key)}\` is ${state} now.\n\n`
    + "If that answer was meant for this, say what happens next and remove the label again; this is asked once.\n";
}
