/**
 * The fixtures `queue-resume-records.test.ts` shares with the test files of the modules split out of its subject.
 */
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { enqueue, type Queue } from "./queue-entries-and-outcomes.ts";
import { markRunning, markStarting,resumeQueue } from "./queue-transitions.ts";

export const T0 = Date.UTC(2026, 9, 25, 15, 0, 0);
export const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
/** `running` started, each in workspace `w<n>`, behind them `queued` still queued. */
export function queueOf(running: readonly string[], queued: readonly string[] = []): Queue {
  const queue = resumeQueue(enqueue(emptyQueue(running.length), [...running, ...queued].map(ticket), { choice: { model: "sonnet", effort: "high" }, now: 0 }));
  let next = queue;
  for (const [index, key] of running.entries()) next = markRunning(markStarting(next, key, { now: 10 }), key, { workspace: `w${index + 1}`, pane: `w${index + 1}:p1` });
  return next;
}
