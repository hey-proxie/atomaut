// @ts-check
/** The hold `disarm` placed (HEY-368): found, checked to be the one that was seen, and ended, the label lifted unless something else wants it. */

import { BOARD_HOLDER,HOLD_PREFIX } from "../../../holds/hold-label.ts";
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import { firstLine } from "../../decisions/decision-route.ts";
import { holdChanges } from "../../merge-holds/decide.ts";
import type { Holds } from "../../merge-holds/decide.types.ts";
import { recordHoldEnd } from "../../merge-holds/ends.ts";
import { wordsOf } from "../../merge-holds/person.ts";
import { amendHolds, recordedHolds, without } from "../../merge-holds/store.ts";
import { releasedAt } from "../../queue-mends/releases.ts";
import { loadAnswers, sessionAnswersPath } from "../../session-asks/session-answers.ts";
import type { Arming,HandHeld, PullArmDependencies } from "../pull-arm-route.types.ts";
import type { UrlHead } from "./hand-hold.types.ts";

export const BOARD_HOLD_LABEL = `${HOLD_PREFIX}${BOARD_HOLDER}`;

/** The hand hold on the pull request at `url` that can be ended: null when there is none, or the board has no `stateDir`, `queue` or `codeHost` operation to end one with. `now` dates the end. */
export function handHeldOf({ stateDir, queue, codeHost, now }: PullArmDependencies, url: string): HandHeld | null {
  if (stateDir === undefined || queue === undefined || !hasFeatures(codeHost, "holdFromQueue")) return null;
  const held = recordedHolds(stateDir);
  return held?.[url]?.byHand === undefined ? null : { stateDir, queue, held, codeHost, now };
}

/**
 * The hand hold `seen` when the conditions of the arm of `pull` were checked, ended: left, with why, when it was disarmed again or something else came to hold it while the decision was written. `record` gives the head.
 */
export async function endUnchangedHold(seen: HandHeld, { pull, record }: Arming): Promise<string | null> {
  const now = unchangedHoldOf(seen, pull.url);
  if (typeof now === "string") return now;
  return otherHolderOf(now, { url: pull.url, head: record.head }) ?? endHandHold(now, { url: pull.url, head: record.head });
}

/**
 * What else wants `hold:board` on the pull request at `url` than the hand hold (or, `ended`, the hold on purpose), in words, or null when nothing does: the record without it is asked whether the sweep would then lift it, so this is no second rule.
 * The record is `held`, the runs are what `queue` says, and the session's answers are those in `stateDir`. The hold after three removals is of the head it was made at: a push since, to `head`, has lifted it, though the card under a hand hold still says held.
 */
export function otherHolderOf({ queue, held, stateDir }: HandHeld, { url, head }: UrlHead, ended: "byHand" | "onPurpose" = "byHand"): string | null {
  const other = withoutKeys(held[url], ended);
  const current = queue();
  const changes = holdChanges(current, { ...held, [url]: other }, loadAnswers(sessionAnswersPath(stateDir)));
  if (changes.lift.includes(url)) return null;
  const person = wordsOf(other);
  if (person !== null) return person;
  const card = current.entries.find((entry) => entry.ticket.key === other.key)?.queueHeads?.[url];
  const queued = card?.holding?.before ?? card;
  if (queued?.step === "held" && changes.forget.includes(url)) return queued.head === head && releasedAt(stateDir, url, head) === undefined ? "the merge queue removed it three times, which a new push lifts" : null;
  return `a round of ${other.key} has not answered`;
}

/** The hand hold on `url`, whose head is `head`, ended: the label lifted through its code host and the record dropped, or, when something else wants the label, only `byHand` dropped. Why the host did not lift it, else null. */
export async function endHandHold(byHand: HandHeld, { url, head }: UrlHead): Promise<string | null> {
  const { stateDir } = byHand;
  if (otherHolderOf(byHand, { url, head }) !== null) {
    amendHolds(stateDir, (holds) => (holds[url] === undefined ? holds : { ...holds, [url]: withoutKeys(holds[url], "byHand") }));
    return null;
  }
  const failure = await liftRefusalOf(byHand, url);
  if (failure !== null) return failure;
  await recordHoldEnd(stateDir, { url, at: byHand.now() });
  amendHolds(stateDir, (holds) => lifted(holds, url, byHand.held));
  return null;
}

/** Why `codeHost`, the one the hand hold is on, did not take `hold:board` off the pull request at `url`, or null once it has. */
async function liftRefusalOf({ codeHost }: HandHeld, url: string): Promise<string | null> {
  try {
    return (await codeHost.holdFromQueue(url, false)) ? null : `${BOARD_HOLD_LABEL} is still on it on the read back`;
  } catch (error) {
    return firstLine(error);
  }
}

/**
 * `holds` once the label of `url` is lifted: its record dropped, or, when it was disarmed again since `seen` while the host was asked, kept and marked `refused`, so the sweep puts the label back. A hand hold that ended meanwhile
 * (the pull request merged or closed) leaves the record to the sweep. PURE.
 */
function lifted(holds: Holds, url: string, seen: Holds): Holds {
  const at = holds[url]?.byHand?.at;
  if (at === undefined) return holds;
  if (at === seen[url].byHand?.at) return without(holds, url);
  return { ...holds, [url]: { ...holds[url], refused: true } };
}

/** The hand hold `seen` on the pull request at `url` as the record has it now, or why it cannot be ended: the record cannot be read, or it was disarmed again while the decision was written. */
export function unchangedHoldOf(seen: HandHeld, url: string): HandHeld | string {
  const held = recordedHolds(seen.stateDir);
  if (held === null) return "the record of held pull requests cannot be read";
  if (held[url]?.byHand?.at !== seen.held[url].byHand?.at) return "its hold changed while the decision was written";
  return { ...seen, held };
}
