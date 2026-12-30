/**
 * The read-back of a promotion, the only place it is allowed to report success: the label on, the backlog label off, the Status moved.
 */
import { PROJECT_NUMBER } from "../../../board-snapshot/board-project.ts";
import { READY_LABEL } from "../../../claims/claim-labels.ts";
import { attempt } from "../../../lib/attempt.ts";
import { BACKLOG_LABEL } from "../../../project/project-vocabulary.ts";
import { READY_STATUS } from "../../title-kind-and-label-refusals/board-choice.ts";
import { isSameLabel } from "../../title-kind-and-label-refusals/label-arguments.ts";
import type { ActOutcome, PromotionSeams } from "../promotion-write.types.ts";
import type { PromotedRowFacts } from "./promotion-read-back.types.ts";

/**
 * #2111: the read-back, and the only place a promotion is allowed to report success.
 *
 * `boardAndVerify`'s pattern, inherited for the reason it was built: a promotion that reports success
 * without confirming the board is the drift it exists to close.
 * @param issueNumber the row's issue number
 * @param session the session named by `--session=`, echoed in the success line when there is one
 * @param dependencies the reads this read-back injects
 * @param dependencies.run the `gh` call, the real one unless a test hands it another
 * @param dependencies.fetchBoardStatus the reader of the row's board Status
 * @param dependencies.fetchLabels the reader of the row's labels
 * @returns
 */
export function verifyPromotion(issueNumber: number, session: string | null, { run, fetchBoardStatus, fetchLabels }: Pick<PromotionSeams, "run" | "fetchBoardStatus" | "fetchLabels">): ActOutcome {
  const after = attempt(() => ({ labels: fetchLabels(issueNumber).labels,
    boardStatus: fetchBoardStatus(issueNumber, { run }) }));
  if (!after.ok) {
    return { ok: false, code: 2, message: `row-file: #${issueNumber}'s promotion was WRITTEN but could not `
      + `be read back, so it is unconfirmed rather than done. ${(after.error as Error).message}` };
  }
  return promotionVerdict(issueNumber, session, after.value);
}

function promotionVerdict(issueNumber: number, session: string | null, after: Parameters<typeof unverifiedPromotionFields>[0]): ActOutcome {
  const missing = unverifiedPromotionFields(after);
  if (missing.length > 0) {
    return { ok: false, code: 2, message: `row-file: #${issueNumber} was written, but the read-back does not `
      + `confirm it -- missing: ${missing.join("; ")}. Refusing to report a promotion it could not confirm.` };
  }
  const by = session ? ` by ${session}` : "";
  return { ok: true, message: `PROMOTED #${issueNumber}${by} -- \`${READY_LABEL}\` on, \`${BACKLOG_LABEL}\` `
    + `off, Project ${PROJECT_NUMBER} Status "${READY_STATUS}"; all three confirmed by a fresh read.` };
}

/**
 * What a fresh read fails to confirm about a promotion, named rather than a boolean: a reader repairing a half-promoted row needs to know which of the three did not stick.
 * The middle clause is an absence, and the only one of the three that nothing checked before: the other two ask whether something landed, and this asks whether something left.
 * @param after the labels and the board Status, read back fresh
 * @param after.labels the row's labels
 * @param after.boardStatus the Status on the board, or `null` when the row is not on it
 * @returns empty when the promotion is confirmed
 */
export function unverifiedPromotionFields(after: PromotedRowFacts): string[] {
  const missing = [];
  if (after.labels.every((label) => !isSameLabel(label, READY_LABEL))) missing.push(`the \`${READY_LABEL}\` label`);
  if (after.labels.some((label) => isSameLabel(label, BACKLOG_LABEL))) missing.push(backlogStillOnRow());
  if (after.boardStatus !== READY_STATUS) missing.push(boardStatusMissing(after.boardStatus));
  return missing;
}

function backlogStillOnRow(): string {
  return `the REMOVAL of \`${BACKLOG_LABEL}\` -- it is still on the row, which is exactly the `
    + "double-counted stock #2111 is about, reported here rather than passed over";
}

function boardStatusMissing(boardStatus: string | null): string {
  return boardStatus === null
    ? `Project ${PROJECT_NUMBER} membership`
    : `Project ${PROJECT_NUMBER} Status (reads "${boardStatus}", not "${READY_STATUS}")`;
}
