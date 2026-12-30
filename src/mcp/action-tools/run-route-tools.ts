/** The tools that act on a run through its card's button: `retry`, `respond`, `approve` and `stop`. */
import { QUESTION_TRIES } from "../../ticket-mode/held-plans/held-plan-question.ts";
import { JUDGE_BOUNDS } from "../../ticket-mode/narrowed-lines/narrowing-judge.ts";
import type { Tool } from "../protocol.types.ts";
import { confirmRefusal, KEY_SCHEMA, keyArgument, objectSchema } from "../tool-arguments.ts";
import { actionTool, CHANGES, DESTROYS, KEY_CONFIRM } from "./action-tool.ts";
import type { ActionDependencies } from "./action-tool.types.ts";
import { runAction } from "./run-action.ts";

const KEY_ONLY = objectSchema({ key: KEY_SCHEMA }, ["key"]);

/** How long a Retry may take: the model's tries at a held plan (HEY-589), and a minute for the tracker. */
const RETRY_MS = QUESTION_TRIES * JUDGE_BOUNDS.timeoutMs + 60_000;

/** The plain run actions: the page's Retry, Respond and Approve. */
const RUN_ACTIONS = [
  { name: "retry", title: "Retry", done: "retried", description: "Start a run again from its ticket, as the card's Retry does: for a crashed, failed or handed-back run. A planning run that stopped at its plan has its workspace closed first, unless one of its worktrees holds a commit or a changed file. A plan the board held is checked again against the ticket's new Decisions: it is attached with no planner run, or a planner amends it, and the answer says which. The board refuses a run it cannot retry, and says why." },
  { name: "respond", title: "Respond", done: "started a round for", description: "Start a round on a finished run's pull requests now, as the card's Respond does: it answers their reviews, comments, conflicts and failing checks." },
  { name: "approve", title: "Approve", done: "approved", description: "Approve a run's draft pull requests, as the card's Approve does: the board marks them ready and sees them through their checks and review." },
] as const;

export function stopTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "stop", title: "Stop a run", annotations: DESTROYS, inputSchema: KEY_CONFIRM,
    description: "Stop a run that is under way, as the card's Stop does. Needs confirm: true." }, async (toolArguments) => {
    const key = keyArgument(toolArguments);
    return confirmRefusal(toolArguments, `stopping ${key}`) ?? runAction(dependencies, { key, verb: "stop", done: "stopped" });
  });
}

/** One tool for each of the plain run actions over the board of `dependencies`, `retry` alone with the time its held plan may need. */
export const runRouteTools = (dependencies: ActionDependencies): Tool[] =>
  RUN_ACTIONS.map(({ name, title, done, description }) => actionTool({ name, title, description, annotations: CHANGES, inputSchema: KEY_ONLY }, (toolArguments) => runAction(dependencies, { key: keyArgument(toolArguments), verb: name, done, ...(name === "retry" && { timeoutMs: RETRY_MS }) })));
