/**
 * What an ask needs before it is written: the chairman's own OK, used once, and three fields that hold no credential.
 */

import { classifyText,VERDICT } from "../inbound/classify.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import { checkMessage } from "../ledger/record-program.ts";
import type { ApprovalCheck, ApprovalResult, RefusalInput } from "../session-queue.types.ts";

/** The step `answers.ts` writes for a "Do it for me" press. */
export const FORME_STEP = "forme";

const MAX_FIELD = 1000;

const TEXT_FIELDS = Object.freeze(["what", "why", "resultWanted"]);

/**
 * Why the ask is refused, or null. A ref that already has an ask is refused, so one OK cannot be replayed into a second ask.
 * @param input what the ask is checked against
 * @param input.lines the delivery ledger lines
 * @param input.asks the asks already in the queue file
 * @param input.fields the ask's what, why and result-wanted text
 * @param input.ref the message ref of the chairman's OK
 * @param input.words the chairman's own words from stdin
 */
export function refusalOf({ lines, asks, fields, ref, words }: RefusalInput): string | null {
  for (const name of TEXT_FIELDS) {
    const problem = fieldProblem(name, fields[name]);
    if (problem !== null) return problem;
  }
  const approval = verifyApproval(lines, { ref, words });
  if (!approval.ok) return approval.why;
  return asks.some((ask) => ask.approvedByMessage === ref) ? `message ${ref} already has an ask: one OK is one ask, so ask the chairman again` : null;
}

function fieldProblem(name: string, value: string): string | null {
  if (typeof value !== "string" || value.trim() === "") return `--${name === "resultWanted" ? "result-wanted" : name} is required`;
  if (value.length > MAX_FIELD) return `--${name} is over ${MAX_FIELD} characters; one line says what, why and what result is wanted`;
  const secret = secretProblem(value);
  return secret === null ? null : `--${name}: ${secret}`;
}

/**
 * The field's refusal, or null when its text is one the classifier would pass on as not a secret. Only a secret verdict refuses here: the classifier's deletion and spending verdicts are about what the chat may pass on, and the chairman's own session may do either with his OK.
 * @param text the text of one field
 */
export function secretProblem(text: string): string | null {
  const verdict = classifyText(text);
  return verdict.verdict === VERDICT.drop || verdict.verdict === VERDICT.withhold ? "it holds something shaped like a credential, so nothing was written; ask without it" : null;
}

/**
 * Is `ref` the chairman's OK? A press is a ledger line; a message needs his words. A press is not an answer, so it leaves the row's label alone.
 * @param lines the delivery ledger lines
 * @param check the OK being checked
 * @param check.ref the message ref the OK names
 * @param check.words the chairman's own words from stdin
 */
export function verifyApproval(lines: LedgerLine[], { ref, words }: ApprovalCheck): ApprovalResult {
  const hasButtonAnswer = lines.some((line) => line.direction === "answer" && line.step === FORME_STEP && line.via === "button" && line.messageRef === ref);
  if (hasButtonAnswer) return { ok: true };
  return checkMessage(lines, { ref, text: words });
}
