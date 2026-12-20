// @ts-check
// module: a verifier run that cannot decide yet (HEY-220) -- the data its line asks for does not cover enough, so the check stays open and is read again later, a bounded number of times. PURE
//
// A CHECK ABOUT A WEEK MAY BE RUN BEFORE THE WEEK IS IN. "If it covers fewer than 7 days, read it again later and do not record a pass" had no outcome to say it: `cannot-run-here` parked the check on a capability nobody lacked, and `failed` filed a chore.
// The run names the time it can be read again; the board clamps it, counts the read, and after `MAX_READS_AGAIN` closes the check failed so a person sees the ticket.
import { closeCheck, EVIDENCE_CHARS, type ChecksFile } from "./checks.ts";

/** The soonest and the latest a check is read again after a `read-again`: an hour stops a run at every refresh, 7 days is the longest a single wait should hide a check. */
export const READ_AGAIN_MIN_MS = 60 * 60_000;
export const READ_AGAIN_MAX_MS = 7 * 24 * 60 * 60_000;

/** How many times a check is read again before the board closes it failed. */
export const MAX_READS_AGAIN = 3;

/**
 * The file with open check `id` left open and due again at `verdict.readAgainAt`, held between an hour and 7 days after `now`; the read is counted and the verifier's tries reset (a `read-again` is a result). Once `MAX_READS_AGAIN` are spent
 * the board closes the check failed, which files the usual follow-up. A check that is missing or not open is left as it was. PURE.
 */
export function readAgain(file: ChecksFile, id: string, verdict: Readonly<{ readAgainAt: number; evidence: string }>, now: number): ChecksFile {
  const check = file.checks[id];
  if (check === undefined || check.state !== "open") return file;
  const times = check.readAgain?.times ?? 0;
  if (times >= MAX_READS_AGAIN) {
    const closed = closeCheck(file, id, { result: "failed", evidence: `still not enough to decide after ${MAX_READS_AGAIN} reads again: ${verdict.evidence}`.slice(0, EVIDENCE_CHARS), by: "board" }, now);
    return closed.ok ? closed.file : file;
  }
  const dueAt = Math.min(Math.max(verdict.readAgainAt, now + READ_AGAIN_MIN_MS), now + READ_AGAIN_MAX_MS);
  const { waitingFor: _waitingFor, ...rest } = check;
  return { checks: { ...file.checks, [id]: { ...rest, dueAt, readAgain: { times: times + 1, why: verdict.evidence }, verifier: { run: null, tries: 0 } } } };
}
