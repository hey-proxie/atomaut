// @ts-check
/** The decision recorded first, then what it decided: the hand hold ended, or the arm bot asked. */

import { whoOf } from "../../board-routes/tracker-write-route/request-checks.ts";
import { firstLine,recordDecision } from "../../decisions/decision-route.ts";
import type { Answer, Body, HeadingField,PullRouteDependencies } from "../index.types.ts";
import type { Armed,Arming, ArmingDependencies, ArmingHost, HandHeld, HandHoldEnded } from "../pull-arm-route.types.ts";
import { refuse } from "./answer-words.ts";
import { holdReason, present } from "./conditions.ts";
import { decisionText,waitingDecisionText } from "./decision-text.ts";
import { endHandHold, endUnchangedHold,unchangedHoldOf } from "./hand-hold.ts";
import type { Waiting } from "./record-then-act.types.ts";

/**
 * The decision that the hand hold of `waiting` ends before its head is approved, recorded in its ticket's Decisions over `dependencies`, headed by `body`'s `who`, then the hold ended: what the decision route refused, a 502 when the hold could
 * not be ended, else the answer. The arm bot is not asked.
 */
export async function recordThenEnd(dependencies: PullRouteDependencies, waiting: Waiting, body: Body): Promise<Answer> {
  const { key, pull, record, byHand, waitsFor } = waiting;
  const [status, written] = await recordDecision(dependencies, key, { text: waitingDecisionText(record, waitsFor), ...whoOf(body), recordOnly: true });
  if (status !== 200) return [status, written];
  const { heading } = written as HeadingField;
  const now = unchangedHoldOf(byHand, pull.url);
  if (typeof now === "string") return stillHeldRefusal(waiting, heading, now);
  const stillHeld = stillHeldOf(waiting, now);
  const failure = await endHandHold(now, { url: pull.url, head: record.head });
  if (failure !== null) return stillHeldRefusal(waiting, heading, failure);
  return [200, { url: pull.url, key, heading, head: record.head, handHoldEnded: true, waitsFor, stillHeld } satisfies HandHoldEnded];
}

/** The 502 for a hand hold on `pull` that is still on for `why`, though the decision stands under `heading` in `key`'s Decisions. */
function stillHeldRefusal({ key, pull }: Pick<Arming, "key" | "pull">, heading: string, why: string): Answer {
  return refuse(502, `the decision was recorded in ${key}'s Decisions under "${heading}", but ${pull.short} is still held: ${why}`);
}

/** What goes on holding `pull`, read as `record`, once the hand hold of `now` ends, `asked` being why an ask holds it: another `hold:` label, whatever else wants `hold:board`, or an ask; null when nothing does. */
function stillHeldOf({ pull, record, asked }: Waiting, now: HandHeld): string | null {
  const held = holdReason(record, now, pull.url);
  const unsaid = asked !== null && held?.includes(asked) === true ? null : asked;
  const holds = present([held, unsaid]);
  return holds.length === 0 ? null : holds.join("; ");
}

/** The decision on `arming` recorded in its ticket's Decisions over `dependencies`, headed by `body`'s `who`, then the arm bot asked: what the decision route refused, else what {@link askArmBot} answers. */
export async function recordThenAsk(dependencies: ArmingDependencies, arming: Arming, body: Body): Promise<Answer> {
  const text = decisionText(arming.record, arming.facts, { approval: arming.approval, endsHandHold: arming.byHand !== null });
  const [status, written] = await recordDecision(dependencies, arming.key, { text, ...whoOf(body), recordOnly: true });
  if (status !== 200) return [status, written];
  const { heading } = written as HeadingField;
  const held = arming.byHand === null ? null : await endUnchangedHold(arming.byHand, arming);
  if (held !== null) return stillHeldRefusal(arming, heading, held);
  return askArmBot(dependencies.codeHost, arming, heading);
}

/** The arm bot asked through `codeHost` for `arming`, whose decision stands under `heading`: what was done, or a 502 that says the decision was recorded. */
async function askArmBot(codeHost: ArmingHost, arming: Arming, heading: string): Promise<Answer> {
  const { key, pull, record, facts, approval } = arming;
  try {
    await codeHost.requestStackMerge({ repo: pull.repository, number: pull.number });
    return [200, { url: pull.url, key, heading, head: record.head, stacked: facts.stacked, approval: approval.at } satisfies Armed];
  } catch (error) {
    return refuse(502, `the decision was recorded in ${key}'s Decisions under "${heading}", but the arm bot could not be asked: ${firstLine(error)}`);
  }
}
