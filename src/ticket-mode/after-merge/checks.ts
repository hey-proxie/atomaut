// @ts-check
/**
 * The After-merge checks on record, and what a runner or a person does to one: it is closed with one line of evidence, and a failed one has its follow-up decided.
 */
import type { CheckRecord, ChecksFile } from "./check-record.types.ts";
import type { CloseOptions, Transition, Unanswered } from "./checks.types.ts";
import { CLOSER_WORDS } from "./checks/closer-words.ts";
import { followUpOf, isFollowUpDecided } from "./follow-up.ts";

export { lineKey } from "../brief-text/ticket-lines/line-key.ts";
export type { CheckRecord, CheckResult, ChecksFile, CheckState, Closer, RecordedRunner, Runner } from "./check-record.types.ts";

export const emptyChecks = (): ChecksFile => ({ checks: {} });

/** The longest line of evidence a check is closed with. */
export const EVIDENCE_CHARS = 300;

const refused = (status: 400 | 404 | 409, error: string): Transition => ({ ok: false, status, error });

/** What an act on a closed `check` is refused with: how it closed, by whom and on what evidence. PURE. */
export const closedSentence = (check: CheckRecord): string => `${check.id} is already ${check.state}, closed by ${CLOSER_WORDS[check.closedBy ?? "person"]}: ${check.result ?? ""}`;

/**
 * Close an open check failed by the board as one that got no result: nobody saw the line not hold, and its follow-up says so. The `evidence` is cut to {@link EVIDENCE_CHARS}. A check that is missing or closed already leaves `file` as it was. PURE.
 * @param file the checks on record
 * @param id the id of the check
 * @param close why no result came, and the time of the close
 * @param close.evidence the one line the check is closed with
 * @param close.now the time of the close
 */
export function closeUnanswered(file: ChecksFile, id: string, { evidence, now }: Unanswered): ChecksFile {
  const check = file.checks[id];
  if (check === undefined) return file;
  const unanswered: ChecksFile = { checks: { ...file.checks, [id]: { ...check, noResult: true } } };
  const closed = closeCheck(unanswered, id, { request: { result: "failed", evidence: evidence.slice(0, EVIDENCE_CHARS), by: "board" }, now });
  return closed.ok ? closed.file : file;
}

/**
 * Close an open check with its result and evidence. A check closed already is refused (409), naming how it closed, and so is a check the file does not hold (404). PURE.
 * @param file the checks on record
 * @param id the id of the check
 * @param options the close the runner asks for, and the time of it
 * @param options.request the close the runner asks for: the result the check closes with, the one line of evidence (or the reason when superseded), and who closes the check, with their name when given
 * @param options.now the time of the close
 */
export function closeCheck(file: ChecksFile, id: string, options: CloseOptions): Transition {
  const { request: { result, evidence, by, who }, now } = options;
  const check = file.checks[id];
  if (check === undefined) return refused(404, `no After-merge check ${id}`);
  if (check.state !== "open") return refused(409, closedSentence(check));
  const refusal = evidenceRefusal(evidence);
  if (refusal !== null) return refused(400, refusal);
  const closed: CheckRecord = { ...check, state: result, result: evidence.trim(), closedBy: by, closedAt: now, ...(who !== undefined && { closedWho: who }) };
  return { ok: true, file: { checks: { ...file.checks, [id]: closed } }, check: closed };
}

/**
 * Why one line of evidence is refused, or null when it is one line of 1 to {@link EVIDENCE_CHARS} characters. PURE.
 * @param evidence the evidence the runner gives
 */
export function evidenceRefusal(evidence: string): string | null {
  const trimmed = evidence.trim();
  if (trimmed === "") return "evidence must say, in one line, what was seen";
  if (/[\r\n]/.test(trimmed)) return "evidence must be one line";
  return trimmed.length > EVIDENCE_CHARS ? `evidence must be at most ${EVIDENCE_CHARS} characters` : null;
}

/**
 * Record a failed check's follow-up: the writer request it was filed by, or null for none. Only a failed check whose follow-up is undecided takes one. PURE.
 * @param file the checks on record
 * @param id the id of the check
 * @param writer the writer request the follow-up was filed by, or null for none
 */
export function decideFollowUp(file: ChecksFile, id: string, writer: string | null): Transition {
  const check = file.checks[id];
  if (check === undefined) return refused(404, `no After-merge check ${id}`);
  if (check.state !== "failed") return refused(409, `${id} is ${check.state}, and only a failed check has a follow-up`);
  if (isFollowUpDecided(check)) return refused(409, `${id}'s follow-up is decided already: ${check.hasNoFollowUp ? "none" : `writer request ${check.followUp}`}`);
  const decided: CheckRecord = { ...check, ...followUpOf(writer) };
  return { ok: true, file: { checks: { ...file.checks, [id]: decided } }, check: decided };
}

/**
 * The request a failed check's follow-up is filed with, pre-filled for the New ticket dialog and the session's `POST /api/writer`. PURE.
 * @param check the failed check
 */
export function followUpText(check: Pick<CheckRecord, "key" | "line" | "result" | "noResult">): string {
  const happened = check.noResult === true ? "got no result" : "failed";
  return [`Follow-up to ${check.key}: its after-merge check ${happened}.`, "", `The check: ${check.line}`, `What was seen: ${check.result ?? ""}`, "", `Related: ${check.key}.`].join("\n");
}
