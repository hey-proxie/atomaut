/**
 * The promote act: the argument checks, then the Status move and the one label write, then the read-back that is the only place a promotion may report success.
 * The arguments, the label write and the read-back are each in `promotion-write/`.
 */
import { fetchLabels as fetchIssueLabels } from "../../row-claim/claim-writes/claim-release-and-decline/row-read.ts";
import { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import { sessionFromArgv } from "../issue-body-and-region-checks/filing-arguments.ts";
import { READY_STATUS } from "../title-kind-and-label-refusals/board-choice.ts";
import { fetchIssueBoardStatus } from "../title-kind-and-label-refusals/filing-read-back.ts";
import { ensureLabelsOn, moveTrackerStatus } from "./board-writes.ts";
import { promoteGate } from "./promotion-gate.ts";
import type { ActOutcome, PromoteAndVerifyDependencies, PromoteDependencies, PromotionSeams } from "./promotion-write.types.ts";
import { writePromotionLabels } from "./promotion-write/label-write.ts";
import { PROMOTE_FLAG, promoteArgvRefusal, promoteFromArgv } from "./promotion-write/promote-arguments.ts";
import { verifyPromotion } from "./promotion-write/promotion-read-back.ts";
import { printRefusal } from "./refusal-printing.ts";

/**
 * #2111: the CLI's promote path. Exit 1 means REFUSED and nothing was changed; exit 2 means something was
 * written and could not be confirmed -- `createIssueForRow`'s own two codes, meaning the same two things.
 * @param argv the list of string
 * @param [dependencies]
 * @param dependencies.run the run
 * @param dependencies.fetchBoardStatus the fetchBoardStatus
 * @param dependencies.fetchLabels the fetchLabels
 * @param dependencies.moveStatus the moveStatus
 * @param dependencies.ensureLabels the ensureLabels
 * @param dependencies.specLint the SpecLintAtPromotion
 * @returns the process exit code
 */
export function promoteRow(argv: string[], dependencies: PromoteDependencies = {}): number {
  const merged = { run: defaultRun, fetchBoardStatus: fetchIssueBoardStatus, fetchLabels: fetchIssueLabels,
    moveStatus: moveTrackerStatus, ensureLabels: ensureLabelsOn, ...dependencies };
  const stray = promoteArgvRefusal(argv);
  if (stray) return printRefusal(stray);
  const issueNumber = promoteFromArgv(argv);
  if (issueNumber === null) {
    return printRefusal(`row-file: \`${PROMOTE_FLAG}<n>\` needs a row number -- \`${PROMOTE_FLAG}2111\`. `
      + "Nothing was changed.");
  }
  return reportPromotion(promoteAndVerify(issueNumber, sessionFromArgv(argv), merged));
}

function reportPromotion(result: ActOutcome): number {
  if (!result.ok) {
    process.stderr.write(`${result.message}\n`);
    return result.code;
  }
  process.stdout.write(`${result.message}\n`);
  return 0;
}

/**
 * #2111: promote #`issueNumber` to Ready as ONE act -- add `ready`, remove `backlog`, move the Status,
 * and report nothing until a fresh read-back confirms all three.
 *
 * Every dependency is injectable for the same reason `createIssueForRow`'s are: a test proves the order, the
 * single label edit, each refusal and the read-back without spawning a real `gh` or reaching GitHub.
 * Module-local, unlike `boardAndVerify`: `promoteRow` is the only caller and the only seam the tests
 * need, so exporting this as well would be a second front door onto one act.
 * @param issueNumber the row's issue number
 * @param session the session named by `--session=`, echoed in the success line when there is one
 * @param dependencies the reads and writes this act injects
 * @param dependencies.run the `gh` call, the real one unless a test hands it another
 * @param dependencies.fetchBoardStatus the reader of the row's board Status
 * @param dependencies.fetchLabels the reader of the row's labels
 * @param dependencies.moveStatus the Status move, as `moveTrackerStatus` says it
 * @param dependencies.ensureLabels the label ensurement on the tracker
 * @param [dependencies.specLint] the spec lint's settings at promotion, when the caller has one
 * @returns
 */
function promoteAndVerify(issueNumber: number, session: string | null, dependencies: PromoteAndVerifyDependencies): ActOutcome {
  const gate = promoteGate(issueNumber, dependencies);
  if (gate.refusal !== null) return { ok: false, code: 1, message: gate.refusal };
  return writePromotion(issueNumber, session, dependencies);
}

/**
 * #2111: the Status FIRST, then the one label write, then the read-back.
 *
 * THAT ORDER IS LOAD-BEARING, and for a different reason than filing's. `boardAndVerify` labels last so
 * no reader ever sees `ready` on a row with no Status (#867's floor). Here the row already HAS a Status,
 * so the argument is the other one: the label write sits behind the Status move, so a Status failure
 * writes nothing at all and leaves the row exactly as it was.
 *
 * The reviewer's should-fix on `3de784b0` is what the rest of this comment answers: ordering alone is not
 * a guarantee, and the second failure has to be survivable too. It is, in three named ways -- the label
 * write is ONE set replacement, so it cannot half-apply (`labelSetForPromotion`); its failure is reported
 * at exit 2 naming the exact state rather than being silent; and the REPAIR is this same act, which is
 * idempotent, so recovery is running it again rather than a hand-written rollback that would itself be a
 * second non-atomic write. `board-and-promotion.test.ts` drives that recovery: a failed write followed by a second
 * run that lands.
 * @param issueNumber the row's issue number
 * @param session the session named by `--session=`, echoed in the success line when there is one
 * @param dependencies the reads and writes this act injects
 * @param dependencies.run the `gh` call, the real one unless a test hands it another
 * @param dependencies.fetchBoardStatus the reader of the row's board Status
 * @param dependencies.fetchLabels the reader of the row's labels
 * @param dependencies.moveStatus the Status move, as `moveTrackerStatus` says it
 * @param dependencies.ensureLabels the label ensurement on the tracker
 * @returns
 */
function writePromotion(issueNumber: number, session: string | null, dependencies: PromotionSeams): ActOutcome {
  const { run, moveStatus } = dependencies;
  const statusResult = moveStatus(issueNumber, READY_STATUS, { run });
  if (!statusResult.moved) return refusedStatusMove(issueNumber, statusResult.reason);
  const failed = writePromotionLabels(issueNumber, dependencies);
  if (failed) return failed;
  return verifyPromotion(issueNumber, session, dependencies);
}

function refusedStatusMove(issueNumber: number, reason: string): ActOutcome {
  return { ok: false, code: 1, message: `row-file: REFUSING to promote -- #${issueNumber}'s Status could `
    + `not be moved to "${READY_STATUS}": ${reason}\n  NOTHING was relabelled: the label `
    + "write sits behind the Status move and never ran, so the row is exactly as it was. Fix the board "
    + "and run this again -- there is no half-promotion to clean up first." };
}
