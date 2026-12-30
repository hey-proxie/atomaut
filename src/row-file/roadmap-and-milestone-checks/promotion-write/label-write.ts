/**
 * The label half of a promotion: the labels read again, the whole set that must replace them, and the one write that does it.
 */
import { CLAIM_LABEL, READY_LABEL } from "../../../claims/claim-labels.ts";
import { attempt } from "../../../lib/attempt.ts";
import { BACKLOG_LABEL } from "../../../project/project-vocabulary.ts";
import { READY_STATUS } from "../../title-kind-and-label-refusals/board-choice.ts";
import { isSameLabel } from "../../title-kind-and-label-refusals/label-arguments.ts";
import { writeLabelSet } from "../board-writes.ts";
import type { LabelReadSeams } from "../promotion-gate.types.ts";
import type { ActRefusal, PromotionSeams } from "../promotion-write.types.ts";
import type { FreshLabels } from "./label-write.types.ts";

/**
 * The label half of a promotion: read, decide, and write once. `null` when there is nothing left to report, which is both "written" and "there was nothing to write".
 * @param issueNumber the row's issue number
 * @param dependencies the reads and writes the label half makes
 * @param dependencies.run the `gh` call
 * @param dependencies.fetchLabels the reader of the row's labels
 * @param dependencies.ensureLabels the label ensurement
 * @returns the refusal to print, or `null`
 */
export function writePromotionLabels(issueNumber: number, dependencies: Pick<PromotionSeams, "run" | "fetchLabels" | "ensureLabels">): ActRefusal | null {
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
 * of resting on it, and `board-and-promotion.test.ts` drives an additive fake to pin that refusal.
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
