/** The two steps a hold and a release both take, neither of which throws: the pull request's draft state changed, and the decision recorded in the ticket's Decisions. */

import { whoOf } from "../../board-routes/tracker-write-route/request-checks.ts";
import { firstLine, recordDecision } from "../../decisions/decision-route.ts";
import type { HeadingField } from "../index.types.ts";
import type { HoldTarget, Recorded } from "../pull-hold-route.types.ts";
import type { DraftChange } from "./draft-and-decision.types.ts";

/** Why the change of draft state `change` asks for did not happen, or null once it has. */
export async function draftFailureOf(change: DraftChange): Promise<string | null> {
  try {
    return (await change()) ? null : "it is not so on the read back";
  } catch (error) {
    return firstLine(error);
  }
}

/** `text` appended to the Decisions of the ticket of `target`, headed by the body's `who`. Never throws. */
export async function decisionRecorded(target: HoldTarget, text: string): Promise<Recorded> {
  const { dependencies, key, body } = target;
  try {
    const [status, written] = await recordDecision(dependencies, key, { text, ...whoOf(body), recordOnly: true });
    return status === 200 ? { heading: (written as HeadingField).heading } : { notRecorded: (written as Readonly<Record<"error", string>>).error };
  } catch (error) {
    return { notRecorded: firstLine(error) };
  }
}
