/** A HOLD: the pull request made a draft, held in the record and in its run's file, labelled, and the reason recorded. */

import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { firstLine } from "../../decisions/decision-route.ts";
import { amendHolds,recordedHolds } from "../../merge-holds/store.ts";
import { appendHeldPull } from "../../pull-opening/held-pulls.ts";
import type { Answer } from "../index.types.ts";
import type { HeldOnPurpose,HoldTarget } from "../pull-hold-route.types.ts";
import { decisionRecorded,draftFailureOf } from "./draft-and-decision.ts";
import { NOTHING_DONE, refuse, short } from "./refusals.ts";
import { directoryOf } from "./run-directory.ts";

/** The pull request of `target` made a draft and held for the `why` of its body. */
export async function hold(target: HoldTarget): Promise<Answer> {
  const { dependencies, pull, key, body } = target;
  const reason = (body.why as string).trim();
  const isReplacing = recordedHolds(dependencies.stateDir)?.[pull.url]?.onPurpose !== undefined;
  const drafted = await draftFailureOf(() => dependencies.codeHost.setDraft(pull.url, true));
  if (drafted !== null) return refuse(502, `the code host did not make ${pull.short} a draft: ${drafted}: ${NOTHING_DONE}`);
  const failure = await placeHold(target, reason);
  if (failure !== null) return refuse(502, `${pull.short} is a draft, but it is not held whole: ${failure}. Call hold_pr again, or release_pr to end it`);
  const why = await decisionRecorded(target, `Hold ${pull.url} at ${short(target.record.head)}: it does not merge, and is not reviewed, until it is released with release_pr. It waits for ${reason}`);
  return [200, { url: pull.url, key, reason, replaced: isReplacing, why } satisfies HeldOnPurpose];
}

/** The hold of `target` for `reason` written to the record and the run's file, then the label put on; why it is not whole, or null. The record stays marked `refused` for the sweep to ask the host again. */
async function placeHold(target: HoldTarget, reason: string): Promise<string | null> {
  try {
    writeHold(target, reason);
    return (await target.dependencies.codeHost.holdFromQueue(target.pull.url, true)) ? null : markRefused(target, "the label is not on it on the read back");
  } catch (error) {
    return markRefused(target, firstLine(error));
  }
}

/** The hold on the pull request of `target` for `reason`, on the record it has or a new one, and a line of the run's file. */
function writeHold(target: HoldTarget, reason: string): void {
  const { dependencies, pull, key, body } = target;
  const now = dependencies.now();
  const hold = { reason, who: typeof body.who === "string" ? body.who : "the owner", at: new Date(now).toISOString() };
  amendHolds(dependencies.stateDir, (holds) => {
    const known = holds[pull.url] === undefined ? { key, since: now, forPerson: true as const } : withoutKeys(holds[pull.url], "refused", "why");
    return { ...holds, [pull.url]: { ...known, onPurpose: hold } };
  });
  appendHeldPull(directoryOf(dependencies.stateDir, key), { url: pull.url, held: true, ...hold });
}

/** The record of the pull request of `target` marked `refused` for `why`, which is returned. */
function markRefused(target: HoldTarget, why: string): string {
  const { dependencies, pull: { url } } = target;
  amendHolds(dependencies.stateDir, (holds) => (holds[url] === undefined ? holds : { ...holds, [url]: { ...holds[url], refused: true, why } }));
  return why;
}
