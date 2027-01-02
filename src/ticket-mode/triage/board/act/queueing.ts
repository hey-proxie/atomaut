// @ts-check
/**
 * Queueing the tickets triage filed that serve the goal (HEY-675), within the day's ceiling and in order of importance. A ticket a person took over, took off the queue or closed is left alone.
 */
import { find } from "../../../queue/queue-entries-and-outcomes.ts";
import { leftToAPersonBy } from "../../../queue/run-log.ts";
import { record } from "../../../queue-store/triage-record.ts";
import type { TriageFiling } from "../../../queue-store/triage-runs.types.ts";
import type { Acting, Step } from "../act.types.ts";
import { countedToday, toQueue } from "../pending.ts";
import type { Queueing } from "./queueing.types.ts";

export const actOnQueueing: Step = async (acting, { filings }) => {
  const waiting = toQueue(filings);
  if (waiting.length === 0) return;
  const { dependencies, settings } = acting;
  const tickets = await dependencies.openTickets();
  const open = new Set(tickets.map(({ key }) => key));
  const left = settings.queuePerDay - countedToday(filings, dependencies.now()).queued;
  await queueInTurn(acting, waiting, { open, left });
};

/** Queue those of `waiting` that are still triage's, by the `open` keys, as many as `left` allows of the day, for the run `acting` is. */
async function queueInTurn(acting: Acting, waiting: readonly TriageFiling[], { open, left }: Queueing): Promise<void> {
  let allowance = left;
  for (const filing of waiting) {
    if (allowance <= 0 || acting.hold.ask()) return;
    if (isSomeoneElses(acting, filing, open)) await record.saveFiling({ stateDir: acting.dependencies.stateDir }, { ...filing, isQueueDropped: true });
    else if (await isQueued(acting, filing)) allowance -= 1;
  }
}

/** Whether the ticket `key` is no longer triage's to queue: on the `queue` already, taken off it by a person, or, not `acted` on in this run, no longer `open`. */
function isSomeoneElses({ dependencies: { queue }, acted }: Acting, { key = "" }: TriageFiling, open: ReadonlySet<string>): boolean {
  const isClosed = !open.has(key) && !acted.filed.includes(key);
  return isClosed || find(queue(), key) !== undefined || leftToAPersonBy(queue(), key) !== null;
}

async function isQueued({ dependencies: { stateDir, now, queueTicket }, acted, failures }: Acting, filing: TriageFiling): Promise<boolean> {
  const key = filing.key as string;
  const refusal = await queueTicket(key);
  if (refusal !== null) {
    failures.push(`${key} was not queued: ${refusal}`);
    return false;
  }
  await record.saveFiling({ stateDir }, { ...filing, queuedAt: now() });
  acted.queued.push(key);
  return true;
}
