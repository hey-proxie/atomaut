// @ts-check
/**
 * The shared reasons of finished tickets (HEY-656, and `questions.ts` for which are asked): each is held as one filing for the owner, and filed by the pass only once a person released it. Nothing else files it, and it takes no place under the daily cap until then.
 */
import { readAllLeftovers } from "../../sibling-results/file.ts";
import { questionsOf } from "../../sibling-results/questions.ts";
import type { Proposal } from "../../sibling-results/sibling-results.types.ts";
import { whyWords } from "../held/held-words.ts";
import type { PassState } from "../pass-state.ts";
import type { PendingDetector } from "../pending.types.ts";
import { lastHeldAs } from "./gather-reads.ts";

/**
 * Hold each shared reason nobody has decided on, and answer those a person released, as filings to be filed.
 * @param state the pass
 */
export async function pendingSharedReasons(state: PassState): Promise<PendingDetector[]> {
  const { files, unread } = await readAllLeftovers(state.ctx.settings.stateDir);
  for (const { path, why } of unread) state.say(`board filing: ${path} could not be read (${why}): what it holds is not put to anyone`);
  return questionsOf(files, state.marked.marks).filter(({ id }) => !state.isDone(id)).flatMap((proposal) => settle(state, proposal));
}

function settle(state: PassState, proposal: Proposal): PendingDetector[] {
  const since = lastHeldAs(state, proposal.id)?.since ?? proposal.at;
  if (!state.marked.released.has(proposal.id)) holdForOwner(state, proposal, since);
  else if (state.isResting(proposal.id)) holdForNextTry(state, proposal, since);
  else return [pendingOf(proposal, since)];
  return [];
}

function holdForOwner(state: PassState, { id, title, tickets, places }: Proposal, since: number): void {
  const act = "a person decides whether it is filed: filing_release(id, confirm: true) files one ticket and queues nothing, filing_dismiss(id, reason, confirm: true) drops it";
  state.holdAside(id, { key: null, since, reason: `${whyWords("same-reason", null)}: ${title}`, act }, { title, runKey: null, why: "same-reason", escalation: null, tickets, places });
}

function holdForNextTry(state: PassState, { id, title }: Proposal, since: number): void {
  state.holdForRetry({ id, title, runKey: null, since, reason: `not filed at the last try, and tried again within 30 min: ${title}` });
}

function pendingOf({ id, title, description }: Proposal, since: number): PendingDetector {
  return { kind: "detector", id, title, runKey: null, target: id, since, released: true, filing: { title, description, who: "the board", decision: "filed for a shared reason that a person released" } };
}
