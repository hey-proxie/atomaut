import { closeCheck, EVIDENCE_CHARS, type ChecksFile } from "./checks.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

/** The soonest and the latest a check is read again after a `read-again`: an hour stops a run at every refresh, 7 days is the longest a single wait should hide a check. */
export const READ_AGAIN_MIN_MS = 60 * 60_000;
export const READ_AGAIN_MAX_MS = 7 * 24 * 60 * 60_000;

/** How many times a check is read again before the board closes it failed. */
export const MAX_READS_AGAIN = 3;

/** What a verifier run said when the data did not cover enough yet (HEY-220): the check `id`, when to read it again and what it saw. */
export type ReadAgain = Readonly<{ id: string; readAgainAt: number; evidence: string }>;

/**
 * The file `file` with open check `id` left open and due again at `readAgainAt`, held between an hour and 7 days after `now`; the read is counted and the verifier's tries reset (a `read-again` is a result). Once `MAX_READS_AGAIN` are spent
 * the board closes the check failed, which files the usual follow-up. A check that is missing or not open is left as it was. The `evidence` is kept as why. PURE.
 */
export function readAgain(file: ChecksFile, { id, readAgainAt, evidence }: ReadAgain, now: number): ChecksFile {
  const check = file.checks[id];
  if (check === undefined || check.state !== "open") return file;
  const times = check.readAgain?.times ?? 0;
  if (times >= MAX_READS_AGAIN) {
    const closed = closeCheck(file, id, { request: { result: "failed", evidence: `still not enough to decide after ${MAX_READS_AGAIN} reads again: ${evidence}`.slice(0, EVIDENCE_CHARS), by: "board" }, now });
    return closed.ok ? closed.file : file;
  }
  const dueAt = Math.min(Math.max(readAgainAt, now + READ_AGAIN_MIN_MS), now + READ_AGAIN_MAX_MS);
  return { checks: { ...file.checks, [id]: { ...withoutKeys(check, "waitingFor"), dueAt, readAgain: { times: times + 1, why: evidence }, verifier: { run: null, tries: 0 } } } };
}
