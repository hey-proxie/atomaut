// @ts-check
/** What the session's answers and the record of holds say of an ask that holds the pull request. */

import { hasFeatures } from "../../../plugins/has-features.ts";
import { firstLine } from "../../decisions/decision-route.ts";
import { askHoldLine,withAsks } from "../../merge-holds/ask.ts";
import { purposeHoldLine } from "../../merge-holds/decide.ts";
import { recordedHolds } from "../../merge-holds/store.ts";
import { loadAnswers,sessionAnswersPath } from "../../session-asks/session-answers.ts";
import type { HandHeld,PullArmDependencies } from "../pull-arm-route.types.ts";

/** Why an ask holds the pull request at `url`, by the queue and the record now, so one declared since the last pass counts too; null when none does, or the board serves no `queue` and `stateDir`, or its `codeHost` can hold nothing. */
export function askRefusalOf({ stateDir, queue, codeHost }: PullArmDependencies, url: string): string | null {
  if (stateDir === undefined || queue === undefined || !hasFeatures(codeHost, "holdFromQueue")) return null;
  const held = recordedHolds(stateDir);
  if (held === null) return null;
  const purpose = held[url]?.onPurpose;
  return purpose === undefined ? askLineOf({ stateDir, queue, held }, url) : purposeHoldLine(purpose);
}

/** {@link askRefusalOf} of `url` over the record `held` of `stateDir` and `queue`: the ask's line, or that the session's answers cannot be read. */
function askLineOf({ stateDir, queue, held }: Pick<HandHeld, "stateDir" | "queue" | "held">, url: string): string | null {
  const answersPath = sessionAnswersPath(stateDir);
  try {
    const hold = withAsks(held, queue(), loadAnswers(answersPath))[url];
    return hold?.ask === undefined ? null : askHoldLine(hold.key, hold.ask);
  } catch (error) {
    return `whether an ask holds it is not known: ${answersPath} cannot be read (${firstLine(error)})`;
  }
}

/** Why the session's answers in `stateDir`, which say what else holds a pull request under a hand hold, cannot be read; null when they can. Read before anything is written. */
export function answersReason({ stateDir }: HandHeld): string | null {
  const path = sessionAnswersPath(stateDir);
  try {
    loadAnswers(path);
    return null;
  } catch (error) {
    return `what else holds it is not known: ${path} cannot be read (${firstLine(error)})`;
  }
}
