// @ts-check

/** What the board holds a plan's narrowings to before it writes them on the ticket (HEY-452): the judge's answer for a plan about to be attached, and no new one for a plan amended while the building runs. */
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import { escalationReason, OFF_LIST_PREFIX } from "../decisions/escalation.ts";
import { isTransient } from "../outside-calls/attach-retry.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { HandedBackOutcome } from "../pool-settle/plan-attach.types.ts";
import { RETRY_ATTACHES } from "../pool-settle/plan-attach-words.ts";
import { askHeadless } from "../readiness/headless-claude.ts";
import type { Judgement, Narrowing } from "./narrowed-lines.types.ts";
import { isWritten, unwrittenNarrowings } from "./narrowing-entry.ts";
import { JUDGE_BOUNDS, judgeNarrowings } from "./narrowing-judge.ts";

/**
 * How the ticket `key` is handed back instead of its plan being attached, or null when the plan may be: each narrowing not on the ticket yet is judged, and none is written unjudged. A tracker that cannot edit a ticket
 * writes nothing, so nothing is judged, and the reviewer still refuses the gap.
 * @param context the pool the run is on
 * @param key the ticket's key
 * @param narrowings the plan's narrowings
 */
export async function narrowingStop(context: PoolContext, key: string, narrowings: readonly Narrowing[]): Promise<HandedBackOutcome | null> {
  if (context.source.updateTicketText === undefined) return null;
  const fresh = await readFresh(context, key);
  if (fresh === null) return unjudged("the ticket could not be read");
  const asked = unwrittenNarrowings(fresh.description, narrowings);
  if (asked.length === 0) return null;
  const ask = context.deps.narrowingJudge ?? askHeadless(realExecAsync, context.settings.stateDir, JUDGE_BOUNDS);
  const judged = await judgeNarrowings(ask, { title: fresh.title, description: fresh.description, narrowings: asked });
  if (typeof judged === "string") return unjudged(judged);
  const words = givenUp(asked, judged);
  return words === null ? null : contradicts(`${words}. ${acceptedBy(context, key)}`);
}

/** What a Decision that accepts a held line of the ticket `key` leads to in the pool `context`: a `retry` attaches a planning run's plan (HEY-589), and a talk session's is its person's to attach. */
function acceptedBy(context: PoolContext, key: string): string {
  const isTalk = context.store.get().entries.some((entry) => entry.ticket.key === key && entry.talk === true);
  return isTalk ? "A Decision on the ticket that accepts it lets the plan through" : RETRY_ATTACHES;
}

/**
 * The stop of a plan amended after the building started that adds a narrowing: the ticket's waivers are settled before the building run. Null when every narrowing is on the ticket already, or on a tracker that cannot edit a ticket and so never held one.
 * @param context the pool the run is on
 * @param key the ticket's key
 * @param narrowings the amended plan's narrowings
 */
export async function addedNarrowingStop(context: PoolContext, key: string, narrowings: readonly Narrowing[]): Promise<HandedBackOutcome | null> {
  if (context.source.updateTicketText === undefined || narrowings.length === 0) return null;
  const fresh = await readFresh(context, key);
  const added = narrowings.filter((narrowing) => fresh === null || !isWritten(fresh.description, narrowing));
  return added.length === 0 ? null : contradicts(`the amended plan narrows ${added.map(({ line }) => `"${line}"`).join(", ")} after the building started, which only a person's Decision can allow`);
}

/** The ticket `key` read fresh by the pool of `context`, or null when the tracker has it not or refuses to give it. A network or server failure is thrown on, for the attach to be tried again. */
async function readFresh(context: PoolContext, key: string): Promise<Ticket | null> {
  try {
    return await context.source.read(key);
  } catch (error) {
    if (isTransient(error)) throw error;
    return null;
  }
}

/** The stop of a plan that may not waive a line, saying `words`, under the `contradicts` item: only a person accepts it. PURE. */
const contradicts = (words: string): HandedBackOutcome => ({ kind: "needs-human", reason: escalationReason("contradicts", words), escalation: "contradicts" });

/** The stop of a plan whose narrowings were not judged, `why` saying what failed: no question, so it is off the escalation list. PURE. */
const unjudged = (why: string): HandedBackOutcome => ({ kind: "needs-human", reason: `${OFF_LIST_PREFIX} the check of the plan's narrowed lines could not run: ${why}` });

/** The words for those of `narrowings` that `judged` says give up what the ticket is for, or null when each keeps it. PURE. */
function givenUp(narrowings: readonly Narrowing[], judged: readonly Judgement[]): string | null {
  const lost = narrowings.flatMap(({ line, reads }, at) => (judged[at].verdict === "gives-up" ? `"${line}" read as "${reads}" (${judged[at].why})` : []));
  return lost.length === 0 ? null : `the plan narrows a line so that the ticket gives up what it is for: ${lost.join("; ")}`;
}
