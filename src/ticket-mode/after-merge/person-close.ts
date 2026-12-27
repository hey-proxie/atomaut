// @ts-check
/** module: which open After-merge checks a person may close by hand (HEY-491). A verifier run, the board's sweep and the migration close theirs through `closeCheck`, which this rule is not part of. */
import { isWaitingOnCapability } from "./verify.ts";
import type { CheckRecord } from "./checks.ts";

/**
 * Why a person's close of the open `check` is refused, or null when it is a person's to close: a `person` check (or one still on the retired `session` runner), and an `agent` check parked on a capability that no verifier run
 * holds or will take: no runner has it, or the check has used all its tries. PURE.
 * @param check the open check
 */
export function personCloseRefusal(check: CheckRecord): string | null {
  const { id, runner } = check;
  if (runner === "board") return `${id} is the board's check, which the board watches itself`;
  if (runner === "ticket") return `${id} waits for the follow-up ticket that does its work`;
  return runner === "agent" && !isLeftParked(check) ? `${id} is an agent's check, which a verifier run closes` : null;
}

/** Whether `check` waits on a capability and no verifier run holds it: the last of its tries may still be running. PURE. */
const isLeftParked = (check: CheckRecord): boolean => isWaitingOnCapability(check) && (check.verifier?.run ?? null) === null;
