/** One verb posted for one run, answered with what became of the run. */
import type { ToolAnswer } from "../protocol.types.ts";
import type { ActionDependencies } from "./action-tool.types.ts";
import type { RetryRead, RunActionSpec } from "./run-action.types.ts";
import { phaseAfter } from "./run-phase.ts";

/**
 * A run action the page's button sends: `POST /api/queue/<key>/<verb>`, answered with the run's phase after it.
 * @param dependencies the board the tools call
 * @param spec the run's action
 * @param spec.key the ticket's key of the run
 * @param spec.verb the route's verb, such as stop or retry
 * @param spec.done the words the answer starts with
 */
export async function runAction(dependencies: ActionDependencies, spec: RunActionSpec): Promise<ToolAnswer> {
  const { key, verb, done, timeoutMs } = spec;
  const queue = await dependencies.board.send(`/api/queue/${encodeURIComponent(key)}/${verb}`, {}, ...(timeoutMs === undefined ? [] : [{ timeoutMs }]));
  return { text: `${done} ${key}${heldPlanWords(queue)}${phaseAfter(queue, key)}` };
}

/** What a retry did with a held plan, as the board's answer `queue` says it (HEY-589), or nothing for an answer with none. PURE. */
function heldPlanWords(queue: unknown): string {
  const retried = (queue as RetryRead | null)?.retried;
  if (retried === undefined) return "";
  return retried.path === "attached" ? ": its held plan was accepted and is attached, with no planner run" : `: a planner amends its held plan, because ${retried.why}`;
}
