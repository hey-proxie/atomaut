// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- queues built with the board's own transitions
import { emptyQueue } from "../queue-store/queue.ts";
import { enqueue, find, replace, type Entry, type Outcome, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { queueNextStep } from "../queue/queue-next-step.ts";
import { finish, markRunning, markStarting } from "../queue/queue-transitions.ts";
import type { Ticket } from "../ticket-source/source.ts";
import type { FinishedWithOptions, NextStepQueuedOptions } from "./kept-pulls-fixture.types.ts";

/**
 * A ticket of the tracker, by key.
 * @param key the ticket's key, such as NBF-1
 */
export const ticketOf = (key: string): Ticket => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: `${key.toLowerCase()}-work`, status: "Backlog", statusOrder: 0, team: "A11", project: null, priority: 0 }) as Ticket;

/**
 * `key` finished on step 1's pull request `url` (a ready pull request, partial) and then queued for its next step: the entry holds no pull request, and the run log holds the one it opened. `more` is set on the queued entry.
 * @param key the ticket's key
 * @param url the step 1 pull request the run finished on
 * @param options the time and the fields of the queued entry
 * @param options.now the time, in milliseconds
 * @param options.more the fields set on the queued entry
 */
export function nextStepQueued(key: string, url: string, options: NextStepQueuedOptions): Queue {
  const { now, more = {} } = options;
  const finished = finishedWith(key, { kind: "ready-pr", prs: [{ repo: url.split("/", 5)[4] ?? "", url }], partial: "step 2 of 2" }, { at: now - 10 });
  const queued = queueNextStep(finished, key, { step: { step: 1, of: 2, prs: [url] }, now: now - 5 });
  return replace(queued, key, (entry) => ({ ...entry, ...more }));
}

/**
 * `key` queued, started, and run to the end of `outcome` at `at`.
 * @param key the ticket's key
 * @param outcome the outcome the run ends with
 * @param options the time the run ends and the queue it is added to
 * @param options.at the time the run ends, in milliseconds
 * @param options.queue the queue the run is added to
 */
export function finishedWith(key: string, outcome: Outcome, options: FinishedWithOptions): Queue {
  const { at, queue = emptyQueue(3) } = options;
  const queued = enqueue(queue, [ticketOf(key)], { choice: { model: "sonnet", effort: "high" }, now: 0 });
  return finish(markRunning(markStarting(queued, key, { now: 1 }), key, { workspace: "w1", pane: "w1:p1" }), key, { outcome, now: at });
}

/**
 * The entry of `key`.
 * @param queue the queue to search
 * @param key the ticket's key
 */
export const entryOf = (queue: Queue, key: string): Entry => find(queue, key)!;
