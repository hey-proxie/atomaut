// @ts-check
/** A pull request there is nothing to ask for: queued, merged or armed already, its hand hold ended unless it merged. */

import type { PullRecord } from "../../../plugins/contracts/code-host-pull-record.types.ts";
import type { Answer } from "../index.types.ts";
import type { AlreadyArmed } from "../pull-arm-route.types.ts";
import type { AlreadyFound } from "./already-armed.types.ts";
import { refuse } from "./answer-words.ts";
import { endHandHold } from "./hand-hold.ts";

/** The answer for the pull request `found` that there is nothing to ask for, its hand hold ended first unless it merged. */
export async function alreadyAnswer(found: AlreadyFound): Promise<Answer> {
  const { key, pull, already, byHand } = found;
  const answer: AlreadyArmed = { url: pull.url, key, already };
  if (byHand === null || already === "merged") return [200, answer];
  const failure = await endHandHold(byHand, { url: pull.url, head: found.head });
  if (failure !== null) return refuse(502, `${pull.short} is already ${already}, but the hold disarm placed could not be ended: ${failure}`);
  return [200, { ...answer, handHoldEnded: true } satisfies AlreadyArmed];
}

/** What the pull request `record` reads as already is, so there is nothing to ask: in the merge queue, merged, or armed with auto-merge; null when none. PURE. */
export function alreadyOf(record: PullRecord): AlreadyArmed["already"] | null {
  if (record.merge.queued) return "queued";
  if (record.state === "merged") return "merged";
  return record.merge.armed ? "armed" : null;
}
