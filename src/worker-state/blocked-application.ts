/**
 * Writes what a `blocked` declaration asks of its row: the native `blockedBy` edge when it names the row it waits on, else the answer label, and the reason posted on the row. Also the ruling check that stops a repeat from undoing a manager's answer.
 */
import { decidedBy, DEFAULT_ANSWERER, MANAGER_SEATS } from "../decisions/decided-by.ts";
import { thrownFields } from "../lib/thrown.ts";
import { withoutKeys } from "../lib/values/without-keys.ts";
import { rows } from "../plugins/rows.ts";
import { TRACKER } from "../ticket-port/github-adapter.ts";
import type { BlockerWriter } from "../ticket-port/port.types.ts";
import type { BlockedApplyDependencies, BlockedOutcome, BlockerEdgeDependencies, BlockerEdgeTarget, LabelDependencies, ReasonComment } from "./blocked-application.types.ts";
import type { Declaration, RowComment } from "./index.types.ts";

/**
 * `blocked` APPLIES THE LABEL ITSELF, AND POSTS THE REASON: the worker never has to remember the `answer:` spelling, the label is created where a
 * repository does not have it yet (`gh issue edit --add-label` refuses an unknown label, #3862), and the comment is what keeps a bare label from
 * being called unexplained (`bareAnswerLabel`).
 *
 * WITH `--on` the wait is a native `blockedBy` edge from this row to the one it waits on, and NO LABEL: nobody is owed an answer, so nobody is woken
 * (the answer is already the edge). If the edge cannot be written the declaration falls back to the label, so the worker is never blocked with no one
 * told; the returned declaration is then the labelled one, which is what the gate reads.
 *
 * Returns the lines the command prints, and the declaration as it must be written. `comments` are the row's (see {@link rulingOn}): the label path
 * writes nothing when a manager has already ruled on this reason.
 * @param declaration the declaration being declared blocked
 * @param deps the code host, the tracker and the blocker writer the edge or label goes through
 * @param deps.gh the code host's runner
 * @param deps.tracker the tracker the row is in
 * @param deps.answerPrefix the prefix of the answer label
 * @param deps.writer writes the native blockedBy edge
 * @param deps.comments the held row's comments, for the ruling check
 */
export function applyBlocked(declaration: Declaration, { gh, tracker, answerPrefix, writer, comments = [] }: BlockedApplyDependencies): BlockedOutcome {
  if (declaration.on === undefined) return applyLabel(declaration, { gh, tracker, answerPrefix, comments });
  return applyBlockerEdge(declaration, { gh, tracker, answerPrefix, writer, comments });
}

function applyBlockerEdge(declaration: Declaration, { gh, tracker, answerPrefix, writer, comments }: BlockerEdgeDependencies): BlockedOutcome {
  const row = String(declaration.row);
  const waitsOn = String(declaration.on);
  const onRepository = declaration.onRepo as string;
  const cause = tryBlockerEdge(writer, { scope: tracker, row, onRepository, waitsOn });
  if (cause !== null) return labelWithoutEdge(declaration, cause, { gh, tracker, answerPrefix, comments });
  postReason({ gh, tracker, row, body: `BLOCKED (\`${declaration.session}\`, declared with \`worker:state\`): ${declaration.reason}\n\nWaits on ${onRepository}#${waitsOn}, a native \`blockedBy\` edge: no answer is owed, so the row carries no \`${answerPrefix}\` label.` });
  return { lines: [`blocked #${row} of ${tracker} by #${waitsOn} of ${onRepository} (native edge, no label) and posted the reason`], declaration };
}

function tryBlockerEdge(writer: BlockerWriter, { scope, row, onRepository, waitsOn }: BlockerEdgeTarget): string | null {
  try {
    writer.addBlocker({ tracker: TRACKER, scope, id: Number(row) }, { tracker: TRACKER, scope: onRepository, id: Number(waitsOn) });
    return null;
  } catch (error) {
    return String(thrownFields(error).stderr ?? thrownFields(error).message ?? error).split("\n", 1)[0];
  }
}

function labelWithoutEdge(declaration: Declaration, cause: string, dependencies: LabelDependencies): BlockedOutcome {
  const row = String(declaration.row);
  const waitsOn = String(declaration.on);
  const onRepository = declaration.onRepo as string;
  const labelled = withoutKeys(declaration, "on", "onRepo");
  const fallback = { ...labelled, to: DEFAULT_ANSWERER };
  const applied = applyLabel(fallback, dependencies);
  return { lines: [`could not write the blockedBy edge on #${waitsOn} of ${onRepository} (${cause}), so #${row} is labelled instead`, ...applied.lines], declaration: fallback };
}

/**
 * THE ONE COMMENT CALL both paths make: the reason, with the body each path names. One call site, so the file's `gh` count does not grow with the edge.
 * @param deps the comment's parts
 * @param deps.gh the code host's runner
 * @param deps.tracker the repository the row is in
 * @param deps.row the row's number, as text
 * @param deps.body the comment's text
 */
function postReason({ gh, tracker, row, body }: ReasonComment): void {
  rows().commentOnIssue({ repo: tracker, issue: row, body, run: gh });
}

/**
 * The label path: the label, then the reason. See {@link applyBlocked}. A ruling on this reason (see {@link rulingOn}) is named, and nothing is written.
 * @param declaration the declaration being declared blocked
 * @param deps the code host, the tracker, the answer prefix and the row's comments
 * @param deps.gh the code host's runner
 * @param deps.tracker the repository the row is in
 * @param deps.answerPrefix the prefix of the answer label
 * @param deps.comments the row's comments, for the ruling check
 */
function applyLabel(declaration: Declaration, { gh, tracker, answerPrefix, comments }: LabelDependencies): BlockedOutcome {
  const row = String(declaration.row);
  const ruling = rulingOn(comments, declaration);
  if (ruling !== null) {
    return { lines: [`#${row} of ${tracker} already has a ruling on this reason: ${ruling.url} (${ruling.createdAt}); no label and no comment were written`], declaration };
  }
  const label = `${answerPrefix}${declaration.to ?? DEFAULT_ANSWERER}`;
  rows().ensureTriageLabel({ repo: tracker, label, description: "a session owes this row an answer", run: gh });
  rows().addLabelToRowIn({ repo: tracker, number: Number(row), label, run: gh });
  postReason({ gh, tracker, row, body: `BLOCKED (\`${declaration.session}\`, declared with \`worker:state\`): ${declaration.reason}\n\nOwed by \`${declaration.to ?? DEFAULT_ANSWERER}\`; the row carries \`${label}\`.` });
  return { lines: [`labelled #${row} of ${tracker} \`${label}\` and posted the reason`], declaration };
}

/**
 * THE RULING ALREADY GIVEN TO THIS REASON. A `blocked` repeat with the reason a manager has ruled on writes no label and no
 * comment: "a ruling is not answered by a repeat", and the label is the contract, so putting it back after the answer reverses the answer with no
 * new fact. A ruling is the row's NEWEST comment by a manager seat (`MANAGER_SEATS`, its last `decided-by` line names the seat), and it counts only
 * when it is newer than the worker's own LAST `BLOCKED` comment with the same reason from the same session. `null` otherwise, so a first declaration,
 * a different reason, and a repeat no manager has answered are all declared as before.
 * @param comments the row's comments
 * @param declaration the declaration being declared blocked
 * @returns the ruling comment, or null when none stands
 */
export function rulingOn(comments: RowComment[], declaration: Declaration): RowComment | null {
  const header = `BLOCKED (\`${declaration.session}\`, declared with \`worker:state\`): ${declaration.reason}`;
  const own = comments.filter((comment) => comment.body.split("\n", 1)[0] === header);
  if (own.length === 0) return null;
  const since = Math.max(...own.map(postedAt));
  const newest = newestOf(comments.filter((comment) => MANAGER_SEATS.includes(decidedBy(comment.body) ?? "")));
  return newest !== null && postedAt(newest) > since ? newest : null;
}

/**
 * When a comment was posted, in epoch milliseconds.
 * @param comment the row's comment
 */
const postedAt = (comment: RowComment): number => Date.parse(comment.createdAt);

/**
 * The comment posted last, or `null` for none; of two posted at the same time the earlier one in the list is kept.
 * @param comments the comments to choose from
 */
function newestOf(comments: RowComment[]): RowComment | null {
  let newest: RowComment | null = null;
  for (const comment of comments) {
    if (newest === null || postedAt(comment) > postedAt(newest)) newest = comment;
  }
  return newest;
}
