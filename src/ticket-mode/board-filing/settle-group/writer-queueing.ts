// @ts-check
/**
 * Handing a run's request to the ticket writer.
 */
import { join } from "node:path";

import { readChoice } from "../../read-routes.ts";
import { noteQueued } from "../../tracker-upkeep/sweep.ts";
import type { HoldReason } from "../agent-filing/agent-hold.types.ts";
import { queueAsked } from "../agent-filing/writer-requests.ts";
import type { AgentQueue } from "../agent-filing/writer-requests.types.ts";
import { withFiled } from "../ledger.ts";
import type { PassState } from "../pass-state.ts";
import type { PendingRequest } from "../pending.types.ts";
import { holdGroup, holdingOf, wouldWords } from "./holding.ts";

/**
 * Hand the run's request `pending` to the ticket writer, or hold it to wait its turn when the writer has no room (it is tried at every pass until it is queued), and record it as filed under the writer run, not counted: the day's cap counts it through the log of agent requests.
 * @param state the pass
 * @param pending the request
 */
export function queueRequest(state: PassState, pending: PendingRequest): void {
  const answer = queueAsked({ queue: agentQueueOf(state), ledger: state.ledger, trackerFull: state.full, released: pending.released }, pending.asked);
  if ("held" in answer) return holdRequest(state, pending, answer.held);
  if ("failed" in answer) {
    state.say(`board filing: ${pending.runKey}'s request to the ticket writer was not queued: ${answer.failed}`);
    return state.holdForRetry({ ...holdingOf(pending), reason: `waiting for the ticket writer (${answer.failed}): ${wouldWords(pending)}` }, "writer");
  }
  const unrecorded = noteQueued(state.ctx.settings.stateDir);
  if (unrecorded !== null) state.say(`board filing: ${unrecorded}`);
  state.record((ledger) => withFiled(ledger, pending.id, { key: answer.id, now: state.at, counted: false }));
  state.say(`board filing: queued ticket-writer request ${answer.id} for ${pending.runKey}'s run`);
}

/**
 * Hold the request `pending`, which queueing it found held.
 * @param state the pass
 * @param pending the request
 * @param why the hold
 */
const holdRequest = (state: PassState, pending: PendingRequest, why: HoldReason): void => holdGroup(state, { group: { ...pending, first: pending, others: [] }, why });

/**
 * What queueing an agent's request needs of the board.
 * @param state the pass
 */
function agentQueueOf(state: PassState): AgentQueue {
  const { settings, store, wake } = state.ctx;
  return { settings, store, choice: () => readChoice(join(settings.stateDir, "tickets", "choice.json")), now: () => state.at, wake: () => wake.run() };
}
