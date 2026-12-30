/**
 * The tickets the board says "has no run on the board" of (HEY-48), as the span record reads them at each pass. PURE.
 *
 * `holderMove` (`board-view/waits/long-waits.ts`) draws that note, in one of four wordings (`idleWords`), for a ticket the queue holds no run of, whatever its phase. Three wordings are an action of the sweep on an idle blocker
 * (`idleBlockers`): complete it, queue it, or read its pull requests first. The fourth is a ticket a queued run waits on that the sweep takes no action on, so a person decides. A span opens for each, and for no other case.
 */
import { idleBlockers } from "../board-view/waits/idle-blocker.ts";
import { waitTarget } from "../board-view/waits/long-waits.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { NoRunInput, PersonDecision } from "./no-run.types.ts";
import type { Holding } from "./record.types.ts";

/** How each form of the note reads in a label: the action the board takes, and `null` for the form where a person decides. */
const FORMS = { complete: "completing it", queue: "queuing it", read: "reading its pull requests" } as const;

/** The tickets with no run on the board that hold queued runs back in the `queue`, as `A11-253 (completing it), holding back A11-254, A11-256`: those the sweep acts on (`idleBlockers`), then those a person decides. PURE. */
export function noRunHolders({ queue }: NoRunInput): Holding[] {
  const acted = idleBlockers(queue.entries).map(({ key, action, blocks }) => ({ key, form: FORMS[action], waiters: blocks }));
  const decided = personDecides(queue, new Set(acted.map(({ key }) => key)));
  return [...acted, ...decided].map(({ key, form, waiters }) => ({ id: key, label: `${key} (${form}), holding back ${waiters.join(", ")}` }));
}

/** The tickets with no run on the board that a queued run among `entries` (of the queue) waits on as a blocker, and that the sweep takes no action on (not among the `acted` keys): a person decides. PURE. */
function personDecides({ entries }: Queue, acted: ReadonlySet<string>): PersonDecision[] {
  const waiting = entries.flatMap((entry) => {
    const target = waitTarget(entry, entries);
    const isIdle = target?.kind === "blocker" && !acted.has(target.key) && entries.every(({ ticket }) => ticket.key !== target.key);
    return isIdle ? { key: target.key, waiter: entry.ticket.key } : [];
  });
  return [...new Set(waiting.map(({ key }) => key))].map((key) => ({ key, form: "a person decides", waiters: waiting.filter((each) => each.key === key).map(({ waiter }) => waiter) }));
}
