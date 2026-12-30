// @ts-check
/**
 * A routed `agent` check with no try left is taken by no run and files no capability ticket, so the board closes it failed with no result, and a follow-up is filed (HEY-602). Its functions are PURE.
 */
import { oneLine } from "../wait-on/wait-types.ts";
import type { CheckRunner } from "./capability.types.ts";
import { routeParked } from "./capability.ts";
import type { CheckRecord, ChecksFile } from "./checks.ts";
import { closeCheck, EVIDENCE_CHARS } from "./checks.ts";
import { MAX_RUN_TRIES } from "./verify.ts";

/** A check parked on a capability that a runner has. */
type RoutedCheck = CheckRecord & Readonly<{ needs: NonNullable<CheckRecord["needs"]> & Readonly<{ routedTo: string }> }>;

const triesOf = (check: CheckRecord): number => check.verifier?.tries ?? 0;

/**
 * {@link routeParked}, where a check this call newly routes with its tries spent is left with exactly one: the runner that has just gained its capability has not tried it. Returns `file` itself when nothing changes.
 * @param file the checks file
 * @param runners the runners parked checks are routed to
 */
export function routeWithTry(file: ChecksFile, runners: readonly CheckRunner[]): ChecksFile {
  const routed = routeParked(file, runners);
  const given = Object.values(routed.checks).filter((check) => check.needs?.routedTo !== undefined && file.checks[check.id].needs?.routedTo === undefined && triesOf(check) >= MAX_RUN_TRIES);
  if (given.length === 0) return routed;
  const retried = given.map((check) => [check.id, { ...check, verifier: { run: null, tries: MAX_RUN_TRIES - 1 } }]);
  return { checks: { ...routed.checks, ...Object.fromEntries(retried) } };
}

/**
 * The file with each open routed `agent` check that no run holds and that has no try left closed failed by the board, as one that got no result. Returns `file` itself when none is.
 * @param file the checks file
 * @param now the time of the close, in milliseconds
 */
export function closeSpentRouted(file: ChecksFile, now: number): ChecksFile {
  return Object.values(file.checks).filter(isSpentRouted).reduce((next, check) => closedWithNoResult(next, check, now), file);
}

function isSpentRouted(check: CheckRecord): check is RoutedCheck {
  return check.state === "open" && check.runner === "agent" && check.needs?.routedTo !== undefined && (check.verifier?.run ?? null) === null && triesOf(check) >= MAX_RUN_TRIES;
}

function closedWithNoResult(file: ChecksFile, check: RoutedCheck, now: number): ChecksFile {
  const { capability, routedTo, why } = check.needs;
  const evidence = oneLine(`no verifier run could answer this in ${triesOf(check)} tries, though ${routedTo} has ${capability}; the last said: ${why}`).slice(0, EVIDENCE_CHARS);
  const unanswered: ChecksFile = { checks: { ...file.checks, [check.id]: { ...check, noResult: true } } };
  const closed = closeCheck(unanswered, check.id, { request: { result: "failed", evidence, by: "board" }, now });
  return closed.ok ? closed.file : file;
}
