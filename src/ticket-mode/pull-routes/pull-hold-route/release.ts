/** A RELEASE, in order: the person's own draft refused, the decision recorded, the pull request marked ready, then the hold ended. */

import { personHoldWords } from "../../../holds/person-hold.ts";
import type { QueueHead } from "../../board-view/queue-head.types.ts";
import { recordedHolds } from "../../merge-holds/store.ts";
import { byFailed, removalHold } from "../../queue-mends/held-removals.ts";
import { releasedAt } from "../../queue-mends/releases.ts";
import type { Answer } from "../index.types.ts";
import type { HoldTarget } from "../pull-hold-route.types.ts";
import { released } from "./after-release.ts";
import { decisionRecorded, draftFailureOf } from "./draft-and-decision.ts";
import { endedWords, endHolds } from "./end-hold.ts";
import { NOTHING_DONE,refuse, short } from "./refusals.ts";
import type { Decided, StatusRefusal } from "./release.types.ts";

/** The pull request of `target` released: see the module's header. */
export async function release(target: HoldTarget): Promise<Answer> {
  const person = await personDraftOf(target);
  if (person !== null) return refuse(person.status, person.error);
  const removed = removedHoldOf(target);
  const why = typeof target.body.why === "string" ? `: ${target.body.why.trim()}` : "";
  if (removed !== undefined && why === "" && isStanding(target)) return refuse(409, unreasonedRefusal(target, removed));
  const from = endedWords(target, removed).join(" and ") || "its hold on purpose";
  const decided = await decisionRecorded(target, `Release ${target.pull.url} at ${short(target.record.head)} from ${from}${why}`);
  if ("notRecorded" in decided) return refuse(409, `refused: ${target.pull.short} is not released, because the decision could not be recorded: ${decided.notRecorded}: ${NOTHING_DONE}`);
  return releaseDecided(target, { heading: decided.heading, removed });
}

/** The hold after removals that the run of the ticket `key` in the queue of `dependencies` records of `pull` at the head of its `record`, or undefined. */
function removedHoldOf({ dependencies, pull, key, record }: HoldTarget): QueueHead | undefined {
  const entry = dependencies.queue().entries.find((each) => each.ticket.key === key);
  const held = removalHold(entry?.queueHeads?.[pull.url]);
  return held?.head === record.head ? held : undefined;
}

/** Whether the hold after removals of `pull`, at the head of its `record`, has no release yet by the state of `dependencies`. */
const isStanding = ({ dependencies, pull, record }: HoldTarget): boolean => releasedAt(dependencies.stateDir, pull.url, record.head) === undefined;

/** Why a release of `pull` with no reason does not end the hold after removals (`removed`), and what does. PURE. */
const unreasonedRefusal = ({ pull }: HoldTarget, removed: QueueHead): string =>
  `refused: ${pull.short} is held because the merge queue removed it ${removed.removals} times${byFailed(removed)}. Give why to end the hold, or push to it: ${NOTHING_DONE}`;

/** The pull request of `target` marked ready and its holds ended, once the decision stands under `heading`; `removed` is its hold after removals. */
async function releaseDecided(target: HoldTarget, { heading, removed }: Decided): Promise<Answer> {
  const { dependencies, pull } = target;
  const ready = await draftFailureOf(() => dependencies.codeHost.setDraft(pull.url, false));
  if (ready !== null) return refuse(502, `the decision was recorded under "${heading}", but the code host did not mark ${pull.short} ready, so nothing was released: ${ready}`);
  const ended = await endHolds(target, removed);
  if ("failure" in ended) return refuse(502, `the decision was recorded under "${heading}" and ${pull.short} marked ready, but its hold did not end: ${ended.failure}. Call release_pr again`);
  return released(target, { heading, ...ended });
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
