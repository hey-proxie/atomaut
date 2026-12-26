// @ts-check

import { replace, type Queue } from "./queue-entries-and-outcomes.ts";
import type { DeclinedPromptAt } from "./queue-declined.types.ts";

/**
 * The pool answered a Claude Code safety prompt on this run No: it is recorded, with the count of declines so far, and the run is not waiting on a person.
 * `told` is false until the agent has been sent why ({@link toldDeclined}).
 * @param queue the queue to record the decline in
 * @param key the key of the run's ticket
 * @param options the declined prompt, and when it was declined
 * @param options.prompt the declined prompt's command, warning and agent
 * @param options.now when the prompt was declined
 */
export function declinedPrompt(queue: Queue, key: string, { prompt, now }: DeclinedPromptAt): Queue {
  return replace(queue, key, ({ prompt: _read, ...entry }) => ({ ...entry, waiting: false, declined: { ...prompt, at: now, count: (entry.declined?.count ?? 0) + 1, told: false } }));
}

/**
 * The agent of a run with a declined safety prompt was told which command was refused and why.
 * @param queue the queue holding the run
 * @param key the key of the run's ticket
 */
export function toldDeclined(queue: Queue, key: string): Queue {
  return replace(queue, key, (entry) => (entry.declined === undefined ? entry : { ...entry, declined: { ...entry.declined, told: true } }));
}

/**
 * The agent of a run was never told of its declined safety prompt, and the log has said so: it says it once.
 * @param queue the queue holding the run
 * @param key the key of the run's ticket
 */
export function lostDecline(queue: Queue, key: string): Queue {
  return replace(queue, key, (entry) => (entry.declined === undefined ? entry : { ...entry, declined: { ...entry.declined, lost: true } }));
}
