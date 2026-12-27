import { closeCheck, EVIDENCE_CHARS, type CheckRecord, type ChecksFile } from "./checks.ts";
import type { Postponement, ReadAgain } from "./read-again.types.ts";
import { waitKey } from "./wait-event.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";

/** The soonest and the latest a check is read again after a `read-again`: an hour stops a run at every refresh, 7 days is the longest a single wait should hide a check. */
export const READ_AGAIN_MIN_MS = 60 * 60_000;
export const READ_AGAIN_MAX_MS = 7 * 24 * 60 * 60_000;

/** How many times a check is read again before the board closes it failed. */
export const MAX_READS_AGAIN = 3;

/**
 * The file `file` with open check `id` left open and due again at `readAgainAt`, held between an hour and 7 days after `now`; the read is counted and the verifier's tries reset (a `read-again` is a result). Once `MAX_READS_AGAIN` are spent
 * the board closes the check failed, which files the usual follow-up. A check that is missing or not open is left as it was. The `evidence` is kept as why, and `waitsFor` replaces the wait before it (HEY-469), unless that event already made the check due once. PURE.
 */
export function readAgain(file: ChecksFile, { id, readAgainAt, evidence, waitsFor }: ReadAgain, now: number): ChecksFile {
  const check = file.checks[id];
  if (check === undefined || check.state !== "open") return file;
  const times = check.readAgain?.times ?? 0;
  if (times >= MAX_READS_AGAIN) {
    const closed = closeCheck(file, id, { request: { result: "failed", evidence: `still not enough to decide after ${MAX_READS_AGAIN} reads again: ${evidence}`.slice(0, EVIDENCE_CHARS), by: "board" }, now });
    return closed.ok ? closed.file : file;
  }
  const dueAt = Math.min(Math.max(readAgainAt, now + READ_AGAIN_MIN_MS), now + READ_AGAIN_MAX_MS);
  return { checks: { ...file.checks, [id]: postponed(check, { dueAt, why: evidence, waitsFor }) } };
}

/** `check` held until `dueAt` for `why`: the read counted, the verifier's tries reset, and `waitsFor` in place of the wait before it, unless that event already made the check due once. PURE. */
function postponed(check: CheckRecord, { dueAt, why, waitsFor }: Postponement): CheckRecord {
  const { times = 0, woke } = check.readAgain ?? {};
  const isNewWait = waitsFor !== undefined && woke?.includes(waitKey(waitsFor)) !== true;
  const readAgain = { times: times + 1, why, ...(woke === undefined ? {} : { woke }) };
  return { ...withoutKeys(check, "waitingFor", "waitsFor"), dueAt, readAgain, verifier: { run: null, tries: 0 }, ...(isNewWait ? { waitsFor } : {}) };
}
