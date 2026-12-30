// @ts-check
/**
 * Posting a close on its ticket: what is still to be posted, the claim on it, and the comment's words.
 */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { CheckRecord, ChecksFile } from "../check-record.types.ts";
import { CLOSER_WORDS } from "./closer-words.ts";

/**
 * The closed checks whose close is still to be posted on the ticket. PURE.
 * @param file the checks on record
 */
export const unpostedChecks = (file: ChecksFile): CheckRecord[] => Object.values(file.checks).filter((check) => check.state !== "open" && check.posted === undefined);

/**
 * Claim a closed check's post: marked posted when it is still to be posted, so a sweep beside this one leaves it. Returns `file` itself when it is not to be posted (any more). PURE.
 * @param file the checks on record
 * @param id the id of the check
 */
export function claimPost(file: ChecksFile, id: string): ChecksFile {
  const check = file.checks[id];
  return check === undefined || check.state === "open" || check.posted !== undefined ? file : withPosted(file, id, true);
}

/**
 * The file with `id`'s `posted` mark set to `posted`, or removed when it is undefined.
 * @param file the checks on record
 * @param id the id of the check
 * @param posted the mark to set, or undefined to remove it
 */
function withPosted(file: ChecksFile, id: string, posted: boolean | undefined): ChecksFile {
  const check = withoutKeys(file.checks[id], "posted");
  return { checks: { ...file.checks, [id]: posted === undefined ? check : { ...check, posted } } };
}

/**
 * Release a claimed post that failed, so the next sweep tries it again. PURE.
 * @param file the checks on record
 * @param id the id of the check
 */
export const releasePost = (file: ChecksFile, id: string): ChecksFile => (file.checks[id] === undefined ? file : withPosted(file, id, undefined));

/**
 * Mark a closed check's close as one this tracker cannot post: it stays on the board alone. PURE.
 * @param file the checks on record
 * @param id the id of the check
 */
export const markUnpostable = (file: ChecksFile, id: string): ChecksFile => (file.checks[id] === undefined ? file : withPosted(file, id, false));

/**
 * The comment a close is posted on its ticket with: what closed, the evidence (or the reason, for a superseded check), and who closed it. PURE.
 * @param check the closed check
 */
export function closeComment(check: CheckRecord): string {
  const label = check.state === "superseded" ? "Reason" : "Evidence";
  return [`After-merge check ${check.state}: ${check.line}`, `${label}: ${check.result ?? ""}`, `Closed by ${CLOSER_WORDS[check.closedBy ?? "person"]} on the ticket board.`].join("\n");
}
