/**
 * What a claimed row declares it is waiting on, as the stall tick reads it: a wait the row names, a condition its body waits on, or a machinery flag the canary is still watching. A holder that is quiet for one of these reasons is not nudged.
 */
import { labelsOf } from "../vocabulary.ts";
import { NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL } from "../../project/project-vocabulary.ts";
import { waitingOn, fleetWaitingOn, describeWaiting } from "../../holds/waiting-condition.ts";
import { declaredWaitsOf, waitItemOf, conditionHolds } from "../../holds/wait-condition.ts";
import type { WaitFacts } from "../../holds/wait-condition.types.ts";
import { CANARY_STATE_FILE } from "../../org-health/claim-and-tick-readings.ts";
import { DEFAULT_CANARY_OPTIONS } from "../../org-health.ts";
import { machineryFlagOn, parseCanaryState, type CanaryState } from "../../org-health/fleet-build-readings.ts";
import { existsSync, readFileSync } from "node:fs";
import type { DeclaredWait, DeclaredWaitInput } from "./declared-waits.types.ts";


/**
 * What a row DECLARES it is waiting on, as a phrase, or `null`. Only the waits that are DATA the org already reads -- a
 * future `Not-before:`, an `answer:<session>` label, a `Fleet-hold-until:` and the chairman's label -- and NOT an open
 * `blockedBy` edge, which `claimReading` treats separately (a holder with nothing built is released from one).
 *
 * `answer:<the holder>` IS NOT A WAIT OF THE HOLDER'S. It says a session owes an answer, and when that session is the one holding the row it
 * is the row waiting on the HOLDER -- the opposite of a holder with a legitimate reason to be quiet. `ceo`'s ruling on the 2026-09-25 stalled
 * sweep (a comment on #2470, section B) has `product-manager` set `answer:<holder>` on each stalled claim to wake it; reading those as
 * declared waits would exempt exactly the rows this cause exists for. An `answer:` owed by ANOTHER session (`answer:product-manager` on a
 * row an orchestrator holds) is the holder waiting on a ruling, and is respected.
 * @param given the claimed row, its holder, and the facts and flags it is read with
 * @param given.row the claimed row
 * @param given.holder the claim's holder session
 * @param given.waitFacts the facts a body `Waiting-for:` is read against, `null` when none
 * @param given.watching the machinery flags the canary is still watching, `null` when its file could not be read
 */
export function declaredWait(given: DeclaredWaitInput): string | null {
  return declaredWaitOf(given)?.phrase ?? null;
}

/**
 * `declaredWait`'s decision with its KIND, which is the `WAIT_FIELDS` key `idle-claimant.ts` counts as a field (#2999): ONE decider for "this
 * row has a wait field", so the idle reading and the clock reading cannot disagree about a row. `blocked` (the label) is not a kind: it names
 * no referent. `fleet-hold` is a `Fleet-hold-until:` line, whose second meaning -- a claim on the workers -- nothing else reads.
 *
 * `canary-hour` is a row that names a machinery flag the canary is still watching (`canaryHourOf`), read after the row's own declared waits so a row that
 * states one keeps its kind.
 * @param given the claimed row, its holder, and the facts and flags it is read with
 * @param given.row the claimed row
 * @param given.holder the claim's holder session
 * @param given.waitFacts the facts a body `Waiting-for:` is read against, `null` when none
 * @param given.watching the machinery flags the canary is still watching, `null` when its file could not be read
 */
export function declaredWaitOf(given: DeclaredWaitInput): DeclaredWait | null {
  const { row, holder, waitFacts, watching } = given;
  if (labelsOf(row).includes(CHAIRMAN_LABEL)) return { kind: "chairman", phrase: `waiting on the chairman (${CHAIRMAN_LABEL})` };
  const waiting = waitingOn({ ...row, blockedBy: { nodes: [] } }) ?? fleetWaitingOn(row);
  if (waiting !== null && !(waiting.kind === "answer" && waiting.session === holder)) {
    const kind = waiting.kind === "date" ? "not-before" : (waiting.kind === "row" ? "blocked-by" : waiting.kind);
    return { kind, phrase: describeWaiting(waiting) };
  }
  return canaryHourOf(row, watching) ?? waitingForOf(row, waitFacts);
}
/**
 * A `Waiting-for:` line in the row's body whose condition is NOT yet true (#1183). The body's own line is read here because `waitingOn` reads only
 * the fields above, so a holder that declared its wait in the body was nudged as though it had declared none. The line is read against the SAME facts
 * the work gate reads for ready rows (`waitFacts`), and a condition that is unknown (`null`: an unread reference, `manual`, an unreadable line) is NOT a
 * declared wait -- a failed read never excuses a quiet holder. A met condition returns `null` on the same tick, so the holder is nudged again.
 *
 * `kind` stays out of `WAIT_RELEASE_KINDS`: a holder with work is not released by it, and one with no work is kept `waiting`, as every unknown kind is.
 * @param row the claimed row
 * @param waitFacts the facts the body's line is read against, `null` when none
 */
export function waitingForOf(row: any, waitFacts: WaitFacts | null): DeclaredWait | null {
  if (waitFacts === null) return null;
  const unmet = declaredWaitsOf(waitItemOf(row, "row")).waits.find((wait) => conditionHolds(wait, waitFacts) === false);
  return unmet === undefined ? null : { kind: "waiting-for", phrase: `Waiting-for: ${unmet.text}` };
}
/**
 * The `canary-hour` decision: a row whose title or body NAMES a flag the canary is still watching, read as `namesOwedKey` reads a name in
 * `flag-switch-ledger.ts` -- a whole word, not a prefix or a dotted part of a longer name.
 * @param row the claimed row
 * @param watching the machinery flags the canary is still watching, `null` when its file could not be read
 */
export function canaryHourOf(row: any, watching: ReadonlySet<string> | null): DeclaredWait | null {
  if (watching === null) return null;
  const text = `${row.title}\n${row.body ?? ""}`;
  const flag = [...watching].find((name) => new RegExp(String.raw`(^|[^\w.])${RegExp.escape(name)}(?![\w.])`).test(text));
  return flag === undefined ? null : { kind: "canary-hour", phrase: `waiting on the machinery canary for \`${flag}\`, which is still inside its hour` };
}
/**
 * The machinery flags the canary is still WATCHING at `now`: switched ON, with no final verdict (`passed` or `reverted`), and inside the hour its `onAt`
 * starts (a flag the gate has not yet started has no `onAt`, and its hour has not begun, so it is watching). Read from the canary file in `stateDir`, the
 * file the gate writes. The names are the file's own keys: `switchFlag` writes only a name in `FLAG_REGISTRY`, so these are the registered flags, and
 * the registry is not imported here because `machinery-flag.ts` imports this family's work-gate modules, and importing it from here throws at load (a TDZ error).
 * `null` when that file cannot be read or is not its shape: a failed read never excuses a quiet holder.
 * @param stateDirectory the state directory the canary file is read from
 * @param now the clock reading the flags are judged at
 */
export function canaryWatching(stateDirectory: string, now: number): ReadonlySet<string> | null {
  const state = readCanaryState(`${stateDirectory}/${CANARY_STATE_FILE}`);
  return state === null ? null : watchingFlags(state, now);
}

function readCanaryState(path: string): CanaryState | null {
  try {
    return parseCanaryState(existsSync(path) ? readFileSync(path, "utf8") : null);
  } catch {
    return null;
  }
}

function watchingFlags(state: CanaryState, now: number): ReadonlySet<string> {
  const windowMs = DEFAULT_CANARY_OPTIONS.windowMinutes * 60_000;
  return new Set(Object.keys(state.flags).filter((name) => {
    const record = state.flags[name];
    return machineryFlagOn(state, name) && record.verdict !== "passed" && record.verdict !== "reverted" && (record.onAt === null || now < record.onAt + windowMs);
  }));
}
