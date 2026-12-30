/** A RELEASE, in order: the person's own draft refused, the decision recorded, the pull request marked ready, then the hold ended. */

import { personHoldWords } from "../../../holds/person-hold.ts";
import { recordedHolds } from "../../merge-holds/store.ts";
import type { Answer } from "../index.types.ts";
import type { HoldTarget } from "../pull-hold-route.types.ts";
import { released } from "./after-release.ts";
import { decisionRecorded, draftFailureOf } from "./draft-and-decision.ts";
import { endPurpose } from "./end-hold.ts";
import { NOTHING_DONE,refuse, short } from "./refusals.ts";
import type { StatusRefusal } from "./release.types.ts";

/** The pull request of `target` released: see the module's header. */
export async function release(target: HoldTarget): Promise<Answer> {
  const person = await personDraftOf(target);
  if (person !== null) return refuse(person.status, person.error);
  const why = typeof target.body.why === "string" ? `: ${target.body.why.trim()}` : "";
  const decided = await decisionRecorded(target, `Release ${target.pull.url} at ${short(target.record.head)} from its hold on purpose${why}`);
  if ("notRecorded" in decided) return refuse(409, `refused: ${target.pull.short} is not released, because the decision could not be recorded: ${decided.notRecorded}: ${NOTHING_DONE}`);
  return releaseDecided(target, decided.heading);
}

/** The pull request of `target` marked ready and its hold ended, once the decision stands under `heading`. */
async function releaseDecided(target: HoldTarget, heading: string): Promise<Answer> {
  const { dependencies, pull } = target;
  const ready = await draftFailureOf(() => dependencies.codeHost.setDraft(pull.url, false));
  if (ready !== null) return refuse(502, `the decision was recorded under "${heading}", but the code host did not mark ${pull.short} ready, so nothing was released: ${ready}`);
  const ended = await endPurpose(target);
  if ("failure" in ended) return refuse(502, `the decision was recorded under "${heading}" and ${pull.short} marked ready, but its hold did not end: ${ended.failure}. Call release_pr again`);
  return released(target, { heading, stillHeld: ended.stillHeld });
}

/** Why a person's own draft of the pull request of `target` keeps it from being released by the board, or why that cannot be said; null when none. */
async function personDraftOf(target: HoldTarget): Promise<StatusRefusal | null> {
  const { dependencies, pull } = target;
  const read = (await dependencies.personHold?.(pull.url)) ?? "untold";
  if (read === "unread") return { status: 503, error: `could not read whether a person holds ${pull.short}: ${NOTHING_DONE}` };
  const hold = read === "untold" ? recordedHolds(dependencies.stateDir)?.[pull.url]?.person : read.hold;
  if (hold?.how !== "draft") return null;
  return { status: 409, error: `refused: ${pull.short} is ${personHoldWords(hold)}, which is theirs to undo: mark it ready on GitHub, then release it: ${NOTHING_DONE}` };
}
