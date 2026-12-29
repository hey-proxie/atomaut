/**
 * The promote act: the argument checks, then the Status move and the one label write, then the read-back that is the only place a promotion may report success.
 */
import { PROJECT_NUMBER } from "../../board/board-snapshot.ts";
import { CLAIM_LABEL, READY_LABEL } from "../../claims/claim-labels.ts";
import { attempt } from "../../lib/attempt.ts";
import { flagValue } from "../../lib/cli-flags.ts";
import { BACKLOG_LABEL } from "../../project/project-vocabulary.ts";
import { fetchLabels as fetchIssueLabels } from "../../row-claim-program.ts";
import { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import { sessionFromArgv } from "../issue-body-and-region-checks/filing-arguments.ts";
import { READY_STATUS } from "../title-kind-and-label-refusals/board-choice.ts";
import { fetchIssueBoardStatus } from "../title-kind-and-label-refusals/filing-read-back.ts";
import { isSameLabel } from "../title-kind-and-label-refusals/label-arguments.ts";
import { ensureLabelsOn, moveTrackerStatus, writeLabelSet } from "./board-writes.ts";
import { promoteGate } from "./promotion-gate.ts";
import type { LabelReadSeams } from "./promotion-gate.types.ts";
import type { ActOutcome, ActRefusal, FreshLabels, PromoteAndVerifyDependencies, PromoteDependencies, PromotedRowFacts, PromotionSeams } from "./promotion-write.types.ts";
import { printRefusal } from "./refusal-printing.ts";

/** #2111: the one flag that makes this invocation a PROMOTE rather than a FILE. */
export const PROMOTE_FLAG = "--promote=";

/**
 * #2111: the CLI's promote path. Exit 1 means REFUSED and nothing was changed; exit 2 means something was
 * written and could not be confirmed -- `createIssue`'s own two codes, meaning the same two things.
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

/**
 * The row this invocation promotes, or `null` when `--promote=` is empty or names something that is not a positive integer. It is read through `flagValue`, the shared extractor, rather than a copy of its lines.
 * `null` covers both "absent" and "malformed": `main` routes on the flag's presence, so by the time this is asked `null` can only mean the value is unusable.
 * @param argv the command's arguments
 * @returns the row number, or `null`
 */
export function promoteFromArgv(argv: string[]): number | null {
  const value = (flagValue(argv, "promote") ?? "").trim();
  return /^[1-9]\d*$/.test(value) ? Number(value) : null;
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
 * Every argument but `--promote=` and `--session=` is refused. A promotion files nothing, so a `--title`, `--body`, `--label` or `--milestone` beside it means a caller who thinks they are filing. `refuseUnknownFlags` cannot catch these, because this command knows them on its other path, and a flag silently ignored is the defect that check exists to end.
 * `--session=<name>` is the one exception: it is accepted and echoed in the success line, because every other act in this org names its session.
 * @param argv the command's arguments
 * @returns the refusal, or `null` when only the allowed arguments are given
 */
export function promoteArgvRefusal(argv: string[]): string | null {
  const stray = argv.filter((a) => !a.startsWith(PROMOTE_FLAG) && !a.startsWith("--session="));
  if (stray.length === 0) return null;
  return `row-file: REFUSING to promote -- \`${PROMOTE_FLAG}<n>\` takes no argument but \`--session=<name>\`, `
    + `and ${stray.length} other(s) were given: ${stray.join(", ")}. A promotion FILES NOTHING: it adds `
    + `\`${READY_LABEL}\`, removes \`${BACKLOG_LABEL}\` and moves the Status of a row that already exists. `
    + "Nothing was changed.";
}

/**
 * #2111: promote #`issueNumber` to Ready as ONE act -- add `ready`, remove `backlog`, move the Status,
 * and report nothing until a fresh read-back confirms all three.
 *
 * Every dependency is injectable for the same reason `createIssue`'s are: a test proves the order, the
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
 * second non-atomic write. `row-file.test.ts` drives that recovery: a failed write followed by a second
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
function verifyPromotion(issueNumber: number, session: string | null, { run, fetchBoardStatus, fetchLabels }: Pick<PromotionSeams, "run" | "fetchBoardStatus" | "fetchLabels">): ActOutcome {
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

/**
 * The label half of a promotion: read, decide, and write once. `null` when there is nothing left to report, which is both "written" and "there was nothing to write".
 * @param issueNumber the row's issue number
 * @param dependencies the reads and writes the label half makes
 * @param dependencies.run the `gh` call
 * @param dependencies.fetchLabels the reader of the row's labels
 * @param dependencies.ensureLabels the label ensurement
 * @returns the refusal to print, or `null`
 */
function writePromotionLabels(issueNumber: number, dependencies: Pick<PromotionSeams, "run" | "fetchLabels" | "ensureLabels">): ActRefusal | null {
  const fresh = freshLabelsForWrite(issueNumber, dependencies);
  if (fresh.refusal !== null) return { ok: false, code: 2, message: fresh.refusal };
  if (promotionLabelsSettled(fresh.labels)) return null;
  const wanted = labelSetForPromotion(fresh.labels);
  const written = attempt(() => setPromotedLabels(issueNumber, wanted, dependencies));
  return written.ok ? null : { ok: false, code: 2, message: failedLabelWrite(issueNumber, written.error) };
}

/**
 * Whether the labels already say what a promotion would write, so nothing need be written. A set write that changes nothing is still a write, and can still clobber, so an already-Ready row costs no label request and still has its three facts verified.
 * The measured half-promoted state, with both labels, is not settled and is repaired by the one write.
 * @param labels the row's labels, as read
 * @returns true when there is nothing to write
 */
export function promotionLabelsSettled(labels: string[]) {
  return labels.some((label) => isSameLabel(label, READY_LABEL)) && labels.every((label) => !isSameLabel(label, BACKLOG_LABEL));
}

/**
 * #2111 REWORK (reviewer's blocker on `3de784b0`, 2026-09-23): THE LABEL WRITE IS ONE SET REPLACEMENT,
 * AND IT IS NOT `gh issue edit --add-label … --remove-label …`.
 *
 * The first version of this act packed the add and the remove into a single `gh issue edit` and claimed
 * that one INVOCATION made them one WRITE. **This repository already records that it does not.**
 * `row-claim.ts`'s #749 comment carries #677's own live reproduction (13:23:15Z): the SAME command's
 * `--remove-label` applied while every `--add-label` in it did not. `gh` resolves label names and applies
 * the halves separately, so a half that fails leaves the other standing -- an invocation count is not an
 * atomicity proof, and a read-back can REPORT the wrong state but never stop it being observed. The
 * reviewer read that comment against this file's claim and was right to refuse it.
 *
 * `PUT /repos/{repo}/issues/{n}/labels` -- GitHub's "Set labels for an issue" -- sets the whole list in
 * ONE request: no add half and no remove half to come apart, so either the row's labels are exactly this
 * list or the request failed and they are UNTOUCHED. Verified at the wire on 2026-09-23 with `GH_DEBUG=api`
 * against a nonexistent row (404, so nothing was written): `-f 'labels[]=<name>'` repeated builds
 * `{"labels":[…]}` and `gh` sends exactly one PUT.
 *
 * **The replacement semantics are not taken on trust.** If this endpoint turned out to be additive,
 * `backlog` would survive the write, and `unverifiedPromotionFields`' middle clause -- the one that asks
 * whether something LEFT -- refuses to report success. The first real run MEASURES the assumption instead
 * of resting on it, and `row-file.test.ts` drives an additive fake to pin that refusal.
 *
 * **What the set form costs, stated rather than hidden.** A full-set write carries every OTHER label the
 * row holds, so a label added by somebody else between the read and the write is ERASED rather than merely
 * outraced. That is why the set is computed from `freshLabelsForWrite`'s read -- one request older, not a
 * Project round trip older -- and why a claim found in that read is refused rather than written over.
 * GitHub offers no compare-and-set on labels (no `If-Match`), so the window narrows and never closes. A
 * delta write has no such window and is not atomic; between erasing a label on a row twice verified
 * unclaimed and silently double-counting a row for 25 minutes, this row's own measurement is what picks.
 *
 * The backlog label goes too: a row that keeps `backlog` beside `ready` is counted as promotable stock while already ready, which distorts the ready-queue and lane-backlog judgements. It is fixed at this write and not in each reader, because a reader fix would leave the row wrong on the board.
 *
 * @param labels the row's labels as read immediately before the write
 * @returns the whole list the row must carry after it: `ready` in, `backlog` out, all else kept
 */
export function labelSetForPromotion(labels: string[]): string[] {
  const kept = labels.filter((label) => !isSameLabel(label, BACKLOG_LABEL) && !isSameLabel(label, READY_LABEL));
  return [READY_LABEL, ...kept];
}

/**
 * Ensures the label exists before the set write, because it is not known whether this endpoint mints a missing name, and that is not a question to answer live.
 * @param issueNumber the row's issue number
 * @param wanted the whole label list the row must carry
 * @param dependencies the seams the label half got
 * @param dependencies.run the `gh` call
 * @param dependencies.ensureLabels the label ensurement
 */
function setPromotedLabels(issueNumber: number, wanted: string[], { run, ensureLabels }: Parameters<typeof writePromotionLabels>[1]): void {
  ensureLabels([READY_LABEL], { run });
  writeLabelSet(run, issueNumber, wanted);
}

function failedLabelWrite(issueNumber: number, error: unknown): string {
  return `row-file: #${issueNumber}'s Status is now "${READY_STATUS}" but `
    + `the label write FAILED -- ${(error as Error).message}\n  The labels are UNTOUCHED: one `
    + `PUT sets the whole list, so there is no half-applied add or remove to unpick -- the row still `
    + `reads \`${BACKLOG_LABEL}\` and is still counted as promotable stock, exactly as before this ran. `
    + `It is NOT in the both-labels state this row is about. What is now inconsistent is the board: `
    + `Status "${READY_STATUS}" beside a \`${BACKLOG_LABEL}\` label.\n  The repair is this act: run `
    + `\`pnpm run row-file --promote=${issueNumber} --session=<you>\` again. It is idempotent -- the `
    + "Status move is a no-op and the label write is the same one request.";
}

/**
 * Reads the labels again immediately before the set write, and asks the claim question a second time. A set write carries every label the row holds, so it must be computed from the newest read: a claim landing in between, written over by a set from an older read, would erase the claim's own labels.
 * The refusals carry code 2, not 1, because the Status is already Ready by the time this is asked, so something has been written.
 * @param issueNumber the row's issue number
 * @param dependencies the label reader
 * @param dependencies.fetchLabels the reader of the row's labels
 * @returns the labels to write from, or the refusal
 */
function freshLabelsForWrite(issueNumber: number, { fetchLabels }: LabelReadSeams): FreshLabels {
  const read = attempt(() => fetchLabels(issueNumber).labels);
  if (!read.ok) return { refusal: unreadLabelsRefusal(issueNumber, read.error) };
  if (read.value.includes(CLAIM_LABEL)) return { refusal: claimedBetweenReads(issueNumber) };
  return { refusal: null, labels: read.value };
}

function claimedBetweenReads(issueNumber: number): string {
  return `row-file: #${issueNumber}'s Status is now "${READY_STATUS}" but the row was CLAIMED `
    + `between the gate's read and this write (\`${CLAIM_LABEL}\` is on it now). REFUSING the label `
    + `write: it sets the whole list, so it would erase the claim's own labels to add \`${READY_LABEL}\`. `
    + `Nothing was relabelled. A claimed row is In progress, not Ready -- move its Status back if that `
    + "is not what the board should say.";
}

function unreadLabelsRefusal(issueNumber: number, error: unknown): string {
  return `row-file: #${issueNumber}'s Status is now "${READY_STATUS}" but its labels could not `
    + `be read, so the label write DID NOT RUN -- a set write computed from a stale read would carry `
    + `whatever the row held a moment ago and erase anything else. ${(error as Error).message}`
    + `\n  The labels are untouched. Run \`--promote=${issueNumber}\` again: it is idempotent.`;
}
